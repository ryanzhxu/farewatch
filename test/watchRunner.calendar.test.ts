import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { serpApiAccounts } from "../src/lib/quota";
import { createTestEnv, insertWatch, stubNetwork, type TestDb } from "./fakeD1";

// CALENDAR_SCREENING_ENABLED is a module constant, so the only way to exercise
// both sides of the gate is to substitute it. Everything else in config stays
// real so the budget arithmetic under test is the production arithmetic.
const screening = { enabled: false };
vi.mock("../src/config", async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    get CALENDAR_SCREENING_ENABLED() {
      return screening.enabled;
    },
  };
});

const { runWatchOnce } = await import("../src/jobs/watchRunner");

// What the real engine returns for a fixed trip length: one point per departure
// date in the range, the return being departure + length. Recorded shape from
// the live call on 2026-12-03.
function calendarPrices(tripLengthDays: number, priceFor: (departure: string) => number) {
  const prices = [];
  for (let day = 19; day <= 26; day++) {
    const departure = `2026-12-${day}`;
    const ret = new Date(Date.parse(`${departure}T00:00:00Z`) + tripLengthDays * 86_400_000)
      .toISOString()
      .slice(0, 10);
    prices.push({ outbound_date: departure, return_date: ret, price: priceFor(departure), low_price: false });
  }
  return { prices };
}

const flightsResponse = {
  best_flights: [
    {
      price: 444,
      flights: [
        {
          flight_number: "AC 123",
          departure_airport: { time: "2026-12-26 08:00" },
          arrival_airport: { time: "2026-12-26 16:00" },
        },
      ],
    },
  ],
  price_insights: { lowest_price: 420, price_level: "low" },
};

let db: TestDb;
let env: unknown;

beforeEach(() => {
  screening.enabled = false;
  const made = createTestEnv();
  env = made.env;
  db = made.db;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("runWatchOnce with screening disabled", () => {
  it("searches the google_flights engine and never touches the calendar engine", async () => {
    // The production default, asserted at runtime rather than inferred from
    // the flag's value: a watch the calendar WOULD suit must still go direct.
    const id = insertWatch(db);
    const net = stubNetwork({ flights: () => flightsResponse });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchOnce(env as never, id);

    expect(net.calls.map((c) => c.engine)).toEqual(["google_flights"]);
  });

  it("does not label an email from the per-date-pair path", async () => {
    const id = insertWatch(db, { max_price_cad: 9999 });
    const net = stubNetwork({ flights: () => flightsResponse });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchOnce(env as never, id);

    expect(net.emails).toHaveLength(1);
    expect((net.emails[0] as { html: string }).html).not.toContain("Calendar screened");
  });

  it("prices exactly one date pair from the cartesian pool", async () => {
    const id = insertWatch(db);
    const net = stubNetwork({ flights: () => flightsResponse });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchOnce(env as never, id);

    expect(net.calls[0].params.outbound_date).toBe("2026-12-19");
    expect(net.calls[0].params.return_date).toBe("2027-01-04");
  });
});

describe("runWatchOnce with screening enabled", () => {
  beforeEach(() => {
    screening.enabled = true;
  });

  it("spends one calendar call and no second call when nothing is near the cap", async () => {
    // The saving, end to end. Cap is $500 and every price here is above it, so
    // the sweep must stop after the screen.
    const id = insertWatch(db);
    const net = stubNetwork({ calendar: () => calendarPrices(9, () => 900) });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchOnce(env as never, id);

    expect(net.calls.map((c) => c.engine)).toEqual(["google_flights_calendar"]);
    expect(net.emails).toHaveLength(0);
  });

  // The window searched is not an itinerary, so it must never render as
  // DEPART and RETURN. But the screen does price real date pairs, and the
  // cheapest one is what the quoted figure belongs to: name it and link it.
  // Reporting the price alone left a fare nobody could go and look at.
  it("names and links the cheapest date pair when nothing clears the cap", async () => {
    const id = insertWatch(db, { report_every_search: 1, always_link: 1 });
    const net = stubNetwork({ calendar: () => calendarPrices(9, () => 900) });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchOnce(env as never, id);

    expect(net.emails).toHaveLength(1);
    const { subject, html } = net.emails[0] as { subject: string; html: string };
    expect(subject).toContain("26 Dec–4 Jan");
    expect(html).toContain("DEPART");
    expect(html).toContain("google.com/travel/flights");
    expect(html).toContain("on%202026-12-26%20through%202027-01-04");
  });

  it("reports the trip length and no link when the screen priced nothing", async () => {
    const id = insertWatch(db, { report_every_search: 1, always_link: 1 });
    const net = stubNetwork({ calendar: () => ({ prices: [] }) });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchOnce(env as never, id);

    expect(net.emails).toHaveLength(1);
    const { subject, html } = net.emails[0] as { subject: string; html: string };
    expect(subject).toContain("9-day trip");
    expect(html).toContain("EARLIEST");
    expect(html).not.toContain("DEPART");
    expect(html).not.toContain("google.com/travel/flights");
  });

  it("confirms a promising date pair with a real search on exactly that pair", async () => {
    // The first query off the cursor is the 9-day trip, where only
    // Dec 26 -> Jan 4 lands inside the Jan 4-12 return window. Everything
    // else is cheaper here, so a stage-two call on any other date would mean
    // the return-window filter leaked.
    const id = insertWatch(db);
    const net = stubNetwork({
      calendar: () => calendarPrices(9, (d) => (d === "2026-12-26" ? 444 : 100)),
      flights: () => flightsResponse,
    });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchOnce(env as never, id);

    expect(net.calls.map((c) => c.engine)).toEqual(["google_flights_calendar", "google_flights"]);
    expect(net.calls[1].params.outbound_date).toBe("2026-12-26");
    expect(net.calls[1].params.return_date).toBe("2027-01-04");
  });

  it("emails the deal once the confirming search agrees it is one", async () => {
    const id = insertWatch(db);
    const net = stubNetwork({
      calendar: () => calendarPrices(9, (d) => (d === "2026-12-26" ? 444 : 100)),
      flights: () => flightsResponse,
    });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchOnce(env as never, id);

    expect(net.emails).toHaveLength(1);
  });

  it("labels the email as calendar screened", async () => {
    const id = insertWatch(db);
    const net = stubNetwork({
      calendar: () => calendarPrices(9, (d) => (d === "2026-12-26" ? 444 : 100)),
      flights: () => flightsResponse,
    });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchOnce(env as never, id);

    expect(net.emails).toHaveLength(1);
    expect((net.emails[0] as { html: string }).html).toContain("Calendar screened");
  });

  it("logs one priced row and one screen note, not one per screened date pair", async () => {
    // Writing all eight screened points would redefine getRollingMedian from
    // "cheapest for this date pair" to "lowest in the window" and corrupt
    // medianThresholdPct alerting for every watch that reads it.
    //
    // Since 2026-12-12 the sweep also notes the cheapest price the screen
    // SAW, so a watch whose cap is far from the market leaves a trace. That
    // is one extra row per sweep, under its own job_type, and the median
    // query excludes it -- see test/screenObservations.test.ts.
    const id = insertWatch(db);
    const net = stubNetwork({
      calendar: () => calendarPrices(9, (d) => (d === "2026-12-26" ? 444 : 100)),
      flights: () => flightsResponse,
    });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchOnce(env as never, id);

    const priced = db.sqlite.prepare(
      "SELECT date_out, date_in, price FROM price_checks WHERE job_type != 'screen'").all();
    const screened = db.sqlite.prepare(
      "SELECT price FROM price_checks WHERE job_type = 'screen'").all();

    expect(priced).toHaveLength(1);
    expect(priced[0]).toMatchObject({ date_out: "2026-12-26", date_in: "2027-01-04", price: 444 });
    // One note for the whole window, not one per date.
    expect(screened).toHaveLength(1);
  });

  it("keeps a single-date watch on the direct path even while enabled", async () => {
    // The shlok_canada shape: one departure date, one return date, so the
    // calendar ties on cost and returns less. Must not take the new path.
    const id = insertWatch(db, {
      id: "w-shlok",
      destinations: JSON.stringify(["YUL", "YYC", "YEG", "YOW", "YHZ", "YWG", "YQB"].map((code) => ({ code, nearby: false }))),
      depart_start: "2026-12-24",
      depart_end: "2026-12-24",
      return_start: "2026-12-28",
      return_end: "2026-12-28",
    });
    const net = stubNetwork({ flights: () => flightsResponse });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchOnce(env as never, id);

    expect(net.calls.map((c) => c.engine)).toEqual(["google_flights"]);
  });

  it("spends nothing at all once the day's budget is exhausted", async () => {
    const id = insertWatch(db);
    // Every account drained, taken from the real list rather than a copy of
    // it: hardcoding "a","b","c" here meant adding accounts four to six left
    // this test passing against a budget that was no longer exhausted.
    const today = new Date().toISOString().slice(0, 10);
    for (const { name: account } of serpApiAccounts(env as never)) {
      db.sqlite
        .prepare("INSERT INTO call_budget_accounts (day, account, calls_used) VALUES (?, ?, 7)")
        .run(today, account);
    }
    const net = stubNetwork({ calendar: () => calendarPrices(9, () => 100) });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchOnce(env as never, id);

    expect(net.calls).toHaveLength(0);
  });

  it("advances the rotation cursor so consecutive sweeps screen different trip lengths", async () => {
    const id = insertWatch(db);
    const net = stubNetwork({ calendar: () => calendarPrices(9, () => 900) });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchOnce(env as never, id);
    await runWatchOnce(env as never, id);

    expect(net.calls.map((c) => c.params.round_trip_days)).toEqual(["9", "10"]);
  });
});

describe("weekend pools under screening", () => {
  beforeEach(() => { screening.enabled = true; });

  // Dec 2026: Fridays fall on the 4th, 11th, 18th, 25th.
  const weekendWatch = () => ({
    id: "w-weekend",
    name: "Weekend trip scan",
    pool_type: "regular",
    destinations: JSON.stringify([{ code: "LAS", nearby: true }, { code: "YYZ", nearby: false }]),
    depart_start: "2026-12-01",
    depart_end: "2026-12-31",
    return_start: "2026-12-01",
    return_end: "2026-12-31",
    max_price_cad: 350,
  });

  it("screens a weekend pool with the calendar engine", async () => {
    const id = insertWatch(db, weekendWatch());
    const net = stubNetwork({ calendar: () => ({ prices: [] }) });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchOnce(env as never, id);

    expect(net.calls.map((c) => c.engine)).toEqual(["google_flights_calendar"]);
    // Friday->Sunday is 2 days; the nearby Saturday variant is 1.
    expect(["1", "2"]).toContain(net.calls[0].params.round_trip_days);
  });

  it("prices only date pairs the weekend pool actually wants", async () => {
    // The calendar returns EVERY departure in December at a 2-day trip. Only
    // the Fridays belong. A Tuesday priced cheaper than every Friday must not
    // win -- if it does, the membership screen has leaked.
    const id = insertWatch(db, weekendWatch());
    const prices = [];
    for (let day = 1; day <= 28; day++) {
      const d = `2026-12-${String(day).padStart(2, "0")}`;
      const back = new Date(Date.parse(d + "T00:00:00Z") + 2 * 86400000).toISOString().slice(0, 10);
      const isFriday = new Date(d + "T00:00:00Z").getUTCDay() === 5;
      prices.push({ outbound_date: d, return_date: back, price: isFriday ? 300 : 50, low_price: false });
    }
    const net = stubNetwork({ calendar: () => ({ prices }), flights: () => flightsResponse });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchOnce(env as never, id);

    const confirm = net.calls.find((c) => c.engine === "google_flights");
    expect(confirm).toBeDefined();
    const chosen = confirm!.params.outbound_date;
    expect(new Date(chosen + "T00:00:00Z").getUTCDay()).toBe(5); // a Friday, not the cheap Tuesday
  });
});
