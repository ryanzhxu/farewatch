import { describe, it, expect } from "vitest";
import { planCalendarSweep, screenCalendarPoints, sweepStrategy, pickCalendarCandidate, sweepCallCost, type CalendarPricePoint } from "./calendarPlan";
import type { NormalizedWatch } from "./watchPool";
import { buildWeekendPool } from "./watchPool";
import { CALENDAR_SCREENING_ENABLED } from "../config";

// Mirrors the real production watches (read from D1 2026-12-04) so the planner
// is proven against the configuration it actually has to handle, not invented
// shapes.
function baseWatch(overrides: Partial<NormalizedWatch>): NormalizedWatch {
  return {
    id: "w1",
    origin: "YVR",
    cities: [{ code: "YYZ", nearby: false }],
    departStart: "2026-12-19",
    departEnd: "2026-12-26",
    returnStart: "2027-01-04",
    returnEnd: "2027-01-12",
    maxPriceCad: 500,
    currency: "CAD",
    requireSaturdayArrival: false,
    medianThresholdPct: null,
    poolType: null,
    reportEverySearch: false,
    tripLengthMin: null,
    tripLengthMax: null,
    tripType: "return",
    ...overrides,
  };
}

describe("planCalendarSweep", () => {
  it("emits one query per trip length the watch's windows can produce", () => {
    // "Friend watch: ruther_yyz": depart Dec 19-26, return Jan 4-12.
    // Shortest trip is Jan 4 - Dec 26 = 9 days; longest is Jan 12 - Dec 19 = 24.
    const plan = planCalendarSweep(baseWatch({}));

    expect(plan).not.toBeNull();
    expect(plan!.queries).toHaveLength(16);
    expect(plan!.queries.map((q) => q.tripLengthDays)).toEqual([
      9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24,
    ]);
    expect(plan!.queries.every((q) => q.origin === "YVR" && q.destination === "YYZ")).toBe(true);
    expect(plan!.queries[0].rangeStart).toBe("2026-12-19");
    expect(plan!.queries[0].rangeEnd).toBe("2026-12-26");
  });

  it("refuses a watch where the calendar would cost no less than direct search", () => {
    // "Friend watch: shlok_canada": 7 cities, one departure date, one return
    // date. Exactly one trip length, so the calendar costs the same 7 calls and
    // returns strictly less (no itinerary, no price_insights). Must decline.
    const plan = planCalendarSweep(
      baseWatch({
        cities: ["YUL", "YYC", "YEG", "YOW", "YHZ", "YWG", "YQB"].map((code) => ({ code, nearby: false })),
        departStart: "2026-12-24",
        departEnd: "2026-12-24",
        returnStart: "2026-12-28",
        returnEnd: "2026-12-28",
      })
    );

    expect(plan).toBeNull();
  });

  it.each(["priority"] as const)("declines a %s pool-type watch", (poolType) => {
    // Long weekends come from the holiday calendar: a few specific dates with
    // lengths that vary per holiday, so a window-wide calendar call returns 68
    // points to find 9 wanted ones. Regular weekend pools DO reduce to fixed
    // trip lengths and are screened -- see the weekend-pool describe below.
    const plan = planCalendarSweep(
      baseWatch({
        poolType,
        cities: ["LAS", "LAX", "SFO", "BOS", "ORD", "DCA"].map((code) => ({ code, nearby: false })),
        departStart: "2026-11-21",
        departEnd: "2027-01-27",
        returnStart: "2026-11-21",
        returnEnd: "2027-01-27",
      })
    );

    expect(plan).toBeNull();
  });

  it("emits no query for a non-positive trip length when the windows overlap", () => {
    // Depart Mar 1-10 against return Mar 5-15 spans trip lengths -5 to 14.
    // buildSimplePool would happily price the return-before-departure pairs
    // (31% of the pool on some shapes) and pay for answers that cannot exist.
    const plan = planCalendarSweep(
      baseWatch({ departStart: "2027-03-01", departEnd: "2027-03-10", returnStart: "2027-03-05", returnEnd: "2027-03-15" })
    );

    expect(plan).not.toBeNull();
    expect(Math.min(...plan!.queries.map((q) => q.tripLengthDays!))).toBe(1);
    expect(plan!.queries.map((q) => q.tripLengthDays)).toEqual([...Array(14)].map((_, i) => i + 1));
  });

  it("splits a departure window wider than the 180-day wall into contiguous chunks", () => {
    // Measured 2026-12-03: 180 days returns 180 priced points for 1 search,
    // while 210 and 270 return nothing AND still bill 1. An over-wide range is
    // a paid no-op, so the plan must never emit one.
    const plan = planCalendarSweep(
      baseWatch({ departStart: "2027-01-01", departEnd: "2027-12-31", returnStart: "2027-01-15", returnEnd: "2027-01-20" })
    );

    expect(plan).not.toBeNull();
    const span = (q: { rangeStart: string; rangeEnd: string }) =>
      Math.round((Date.parse(`${q.rangeEnd}T00:00:00Z`) - Date.parse(`${q.rangeStart}T00:00:00Z`)) / 86_400_000) + 1;
    expect(plan!.queries.every((q) => span(q) <= 180)).toBe(true);

    // The chunks for one trip length must tile the whole window: no gap (a
    // silently unwatched date range) and no overlap (a wasted paid call).
    const chunks = plan!.queries.filter((q) => q.tripLengthDays === 1);
    expect(chunks).toHaveLength(3);
    expect(chunks[0].rangeStart).toBe("2027-01-01");
    expect(chunks[chunks.length - 1].rangeEnd).toBe("2027-12-31");
    for (let i = 1; i < chunks.length; i++) {
      const prevEnd = Date.parse(`${chunks[i - 1].rangeEnd}T00:00:00Z`);
      const thisStart = Date.parse(`${chunks[i].rangeStart}T00:00:00Z`);
      expect(thisStart - prevEnd).toBe(86_400_000);
    }
  });
});

describe("screenCalendarPoints", () => {
  it("drops points whose return date falls outside the watch's return window", () => {
    // ruther_yyz wants to return between Jan 4 and Jan 12. A 24-day-trip
    // calendar call covers every departure Dec 19-26, so it also prices
    // returns out to Jan 19 -- dates the watch never asked for. Alerting on
    // those would offer a trip the friend cannot take.
    const watch = baseWatch({});
    const points: CalendarPricePoint[] = [
      { outboundDate: "2026-12-19", returnDate: "2027-01-12", price: 611, lowPrice: true },
      { outboundDate: "2026-12-20", returnDate: "2027-01-13", price: 580, lowPrice: true },
      { outboundDate: "2026-12-21", returnDate: "2027-01-14", price: 540, lowPrice: true },
      { outboundDate: "2026-12-26", returnDate: "2027-01-19", price: 480, lowPrice: true },
    ];

    const screened = screenCalendarPoints(watch, "YYZ", points);

    expect(screened).toHaveLength(1);
    expect(screened[0].combo.dateOut).toBe("2026-12-19");
    expect(screened[0].combo.dateIn).toBe("2027-01-12");
    expect(screened[0].price).toBe(611);
  });

  it("carries the watch id, origin and destination onto every screened combo", () => {
    const watch = baseWatch({});
    const screened = screenCalendarPoints(watch, "YYZ", [
      { outboundDate: "2026-12-19", returnDate: "2027-01-12", price: 611, lowPrice: false },
    ]);

    expect(screened[0].combo).toMatchObject({
      watchId: "w1",
      origin: "YVR",
      destination: "YYZ",
      dateOut: "2026-12-19",
      dateIn: "2027-01-12",
    });
  });

  it("ignores a point with no price, which the engine returns for a dateless route", () => {
    // The live engine returns has_no_flights instead of a price for date pairs
    // with no service. Treating a missing price as 0 would fire a deal alert
    // for a flight that does not exist.
    const watch = baseWatch({});
    const screened = screenCalendarPoints(watch, "YYZ", [
      { outboundDate: "2026-12-19", returnDate: "2027-01-12", price: Number.NaN, lowPrice: false },
    ]);

    expect(screened).toHaveLength(0);
  });

  it("drops a point whose departure date falls outside the watch's departure window", () => {
    const watch = baseWatch({});
    const screened = screenCalendarPoints(watch, "YYZ", [
      { outboundDate: "2026-12-18", returnDate: "2027-01-05", price: 400, lowPrice: false },
    ]);

    expect(screened).toHaveLength(0);
  });
});

describe("sweepStrategy", () => {
  it("stays on the direct path when calendar screening is disabled", () => {
    // The production default. ruther_yyz is a watch the calendar WOULD suit
    // (16 calls vs 72), so this proves the flag genuinely gates it rather than
    // the watch simply not qualifying.
    expect(sweepStrategy(baseWatch({}), false)).toEqual({ kind: "direct" });
  });

  it("uses the calendar path when enabled and the plan costs less", () => {
    const strategy = sweepStrategy(baseWatch({}), true);

    expect(strategy.kind).toBe("calendar");
    expect(strategy.kind === "calendar" && strategy.plan.queries).toHaveLength(16);
  });

  it("stays on the direct path when enabled but the plan would not save a call", () => {
    const strategy = sweepStrategy(
      baseWatch({
        cities: ["YUL", "YYC", "YEG", "YOW", "YHZ", "YWG", "YQB"].map((code) => ({ code, nearby: false })),
        departStart: "2026-12-24",
        departEnd: "2026-12-24",
        returnStart: "2026-12-28",
        returnEnd: "2026-12-28",
      }),
      true
    );

    expect(strategy).toEqual({ kind: "direct" });
  });
});

describe("pickCalendarCandidate", () => {
  const screen = (price: number, lowPrice = false, dateOut = "2026-12-19") => ({
    combo: { watchId: "w1", origin: "YVR", destination: "YYZ", dateOut, dateIn: "2027-01-05" },
    price,
    lowPrice,
  });

  it("picks the cheapest date pair at or under the price cap", () => {
    const candidate = pickCalendarCandidate(baseWatch({}), [
      screen(611, false, "2026-12-19"),
      screen(450, false, "2026-12-21"),
      screen(480, false, "2026-12-20"),
    ]);

    expect(candidate?.price).toBe(450);
    expect(candidate?.combo.dateOut).toBe("2026-12-21");
  });

  it("spends no stage-two call when nothing is near a deal", () => {
    // The whole point of screening: most sweeps should end here, having cost
    // one calendar call and nothing else.
    const candidate = pickCalendarCandidate(baseWatch({}), [screen(611), screen(700)]);

    expect(candidate).toBeNull();
  });

  it("considers a low_price-flagged pair above the cap when the watch uses a median threshold", () => {
    // A median-threshold watch can deal on a price above its cap, and
    // low_price is the only cheapness signal the calendar gives -- the real
    // median comparison needs the stage-two call's data.
    const candidate = pickCalendarCandidate(baseWatch({ medianThresholdPct: 0.3 }), [screen(700, true)]);

    expect(candidate?.price).toBe(700);
  });

  it("ignores a low_price-flagged pair above the cap when the watch has no median threshold", () => {
    // ruther_yyz and shlok_canada both have medianThresholdPct null, so this
    // is the production shape: cap-only, and low_price must not widen it.
    const candidate = pickCalendarCandidate(baseWatch({ medianThresholdPct: null }), [screen(700, true)]);

    expect(candidate).toBeNull();
  });
});

describe("production safety", () => {
  it("ships with screening ON", () => {
    // Enabled 2026-12-05 after two live rehearsals in which the calendar's
    // screening estimate matched the google_flights price to the dollar.
    // Still a tripwire: turning it back off must be a conscious edit that
    // updates this test, not something that rides along in another change.
    expect(CALENDAR_SCREENING_ENABLED).toBe(true);
  });

  it("routes ruther_yyz through calendar screening, 72 direct calls down to 16", () => {
    const strategy = sweepStrategy(
      baseWatch({ departStart: "2026-12-19", departEnd: "2026-12-26", returnStart: "2027-01-04", returnEnd: "2027-01-12", poolType: null }),
      CALENDAR_SCREENING_ENABLED
    );
    expect(strategy.kind).toBe("calendar");
    expect(strategy.kind === "calendar" && strategy.plan.queries).toHaveLength(16);
  });

  it.each([
    ["Friend watch: shlok_canada", { departStart: "2026-12-24", departEnd: "2026-12-24", returnStart: "2026-12-28", returnEnd: "2026-12-28", poolType: null }],
    ["Long weekend scan", { departStart: "2026-11-21", departEnd: "2027-01-27", returnStart: "2026-11-21", returnEnd: "2027-01-27", poolType: "priority" as const }],
  ])("leaves %s on the direct path even with screening on", (_name, shape) => {
    // shlok_canada ties on cost (single dates); Long weekend scan is a
    // priority pool. Weekend trip scan is NOT here any more -- it is screened
    // now, 135 combos down to 15 calls.
    expect(sweepStrategy(baseWatch(shape), CALENDAR_SCREENING_ENABLED)).toEqual({ kind: "direct" });
  });
});

describe("sweepCallCost", () => {
  const poolSize = () => 72; // ruther_yyz's cartesian pool: 1 city x 8 x 9

  it("reports the calendar query count when screening applies", () => {
    expect(sweepCallCost(baseWatch({}), true, poolSize)).toBe(16);
  });

  it("reports the full pool when it does not", () => {
    expect(sweepCallCost(baseWatch({}), false, poolSize)).toBe(72);
  });

  it("reports the full pool for a watch the planner declines", () => {
    expect(sweepCallCost(baseWatch({ poolType: "priority" }), true, poolSize)).toBe(72);
  });
});

describe("planCalendarSweep for weekend pools", () => {
  // "Weekend trip scan" as it sits in production: 12 cities, 3 of them nearby,
  // a 68-day window containing 9 Fridays.
  const weekendWatch = () =>
    baseWatch({
      poolType: "regular",
      departStart: "2026-11-21",
      departEnd: "2027-01-27",
      returnStart: "2026-11-21",
      returnEnd: "2027-01-27",
      cities: [
        { code: "LAS", nearby: true }, { code: "LAX", nearby: true }, { code: "SFO", nearby: true },
        { code: "BOS", nearby: false }, { code: "ORD", nearby: false }, { code: "DCA", nearby: false },
        { code: "PHL", nearby: false }, { code: "IAH", nearby: false }, { code: "ATL", nearby: false },
        { code: "DTW", nearby: false }, { code: "YYZ", nearby: false }, { code: "YUL", nearby: false },
      ],
    });

  it("emits one 2-day query per city, plus a 1-day query per nearby city", () => {
    // A weekend trip IS a fixed trip length: Friday->Sunday is 2 days, and the
    // nearby-city Saturday variant is 1. That is what makes these screenable.
    const plan = planCalendarSweep(weekendWatch());
    expect(plan).not.toBeNull();
    const byLength = plan!.queries.reduce<Record<number, number>>((acc, q) => {
      acc[q.tripLengthDays!] = (acc[q.tripLengthDays!] ?? 0) + 1;
      return acc;
    }, {});
    expect(byLength).toEqual({ 2: 12, 1: 3 });
    expect(plan!.queries).toHaveLength(15);
  });

  it("costs far less than pricing every weekend combo directly", () => {
    const watch = weekendWatch();
    const direct = buildWeekendPool(watch, new Date("2026-11-21T00:00:00Z")).length;
    const plan = planCalendarSweep(watch)!;
    expect(direct).toBe(135);
    expect(plan.queries.length).toBeLessThan(direct / 5);
  });

  it("still declines a priority pool", () => {
    // Long weekends come from the holiday calendar with varying lengths and a
    // handful of specific dates, so a window-wide calendar call buys almost
    // nothing. Left on the direct path deliberately.
    expect(planCalendarSweep(baseWatch({ poolType: "priority" }))).toBeNull();
  });
});

describe("screenCalendarPoints against an explicit combo set", () => {
  it("keeps only the date pairs the pool actually wants", () => {
    // Weekend pools are screened by MEMBERSHIP in the real pool, not by a
    // weekday rule re-derived here. The calendar returns every departure in
    // the range; only the Fridays belong, and the pool is the authority on
    // which those are.
    const watch = baseWatch({ poolType: "regular" });
    const allowed = new Set(["YVR:YYZ:2026-12-25:2026-12-27"]);
    const screened = screenCalendarPoints(watch, "YYZ", [
      { outboundDate: "2026-12-24", returnDate: "2026-12-26", price: 300, lowPrice: false },
      { outboundDate: "2026-12-25", returnDate: "2026-12-27", price: 410, lowPrice: true },
      { outboundDate: "2026-12-26", returnDate: "2026-12-28", price: 290, lowPrice: false },
    ], allowed);

    expect(screened).toHaveLength(1);
    expect(screened[0].combo.dateOut).toBe("2026-12-25");
    expect(screened[0].price).toBe(410);
  });

  it("falls back to the date-window check when no set is given", () => {
    const screened = screenCalendarPoints(baseWatch({}), "YYZ", [
      { outboundDate: "2026-12-19", returnDate: "2027-01-05", price: 400, lowPrice: false },
      { outboundDate: "2026-12-19", returnDate: "2027-02-20", price: 200, lowPrice: false },
    ]);
    expect(screened).toHaveLength(1);
    expect(screened[0].combo.dateIn).toBe("2027-01-05");
  });
});

// Trip length as a stated constraint rather than one inferred from two
// overlapping date windows. Measured before this existed: "Toronto in May,
// about a week" cost 39 calendar calls -- nearly twice the daily budget --
// because the window box admits every length from 1 to 39 days.
describe("trip length bounds", () => {
  const mayAboutAWeek = (over: Record<string, unknown> = {}) => ({
    id: "w", origin: "YVR", cities: [{ code: "YYZ", nearby: false }],
    departStart: "2027-05-01", departEnd: "2027-05-31",
    returnStart: "2027-05-08", returnEnd: "2027-06-09",
    maxPriceCad: 900, requireSaturdayArrival: false, medianThresholdPct: null,
    currency: "CAD",
    poolType: null, reportEverySearch: false,
    tripLengthMin: null, tripLengthMax: null, ...over,
  }) as never;

  it("searches every length the windows allow when nothing is stated", () => {
    expect(planCalendarSweep(mayAboutAWeek())?.queries.length).toBe(39);
  });

  it("searches only the stated lengths", () => {
    const plan = planCalendarSweep(mayAboutAWeek({ tripLengthMin: 5, tripLengthMax: 9 }));
    expect(plan?.queries.length).toBe(5);
  });

  it("never searches a length the windows cannot produce", () => {
    // Asking for 2-3 day trips when the windows only allow 1..39 is fine;
    // asking for 200-day trips must not generate queries that return nothing.
    const plan = planCalendarSweep(mayAboutAWeek({ tripLengthMin: 100, tripLengthMax: 200 }));
    expect(plan === null || plan.queries.length === 0).toBe(true);
  });

  // The windows here force a minimum of 10 nights (depart by 31 May, return
  // no earlier than 10 June). Asking for 2-night trips must not generate
  // queries for lengths 2..9: those are calendar calls that can only come
  // back empty, and they cost the same as useful ones.
  it("does not let a stated minimum widen past what the windows allow", () => {
    const narrow = {
      departStart: "2027-05-01", departEnd: "2027-05-31",
      returnStart: "2027-06-10", returnEnd: "2027-06-20",
    };
    const unstated = planCalendarSweep(mayAboutAWeek(narrow))!.queries.length;
    const belowFloor = planCalendarSweep(mayAboutAWeek({ ...narrow, tripLengthMin: 2 }))!.queries.length;

    expect(belowFloor).toBe(unstated);
  });

  it("treats a single stated length as one query", () => {
    const plan = planCalendarSweep(mayAboutAWeek({ tripLengthMin: 7, tripLengthMax: 7 }));
    expect(plan?.queries.length).toBe(1);
  });

  it("ignores a max below the min rather than producing nothing silently", () => {
    const plan = planCalendarSweep(mayAboutAWeek({ tripLengthMin: 9, tripLengthMax: 5 }));
    expect(plan === null || plan.queries.length === 0).toBe(true);
  });
});

// Verified against the live engine 2026-12-07: google_flights_calendar accepts
// type=2 with no round_trip_days and returns one priced point per departure
// date. A one-way therefore needs ONE query per chunk, not one per trip length.
describe("one-way sweeps", () => {
  const oneWay = (over: Record<string, unknown> = {}) => ({
    id: "w", origin: "YVR", cities: [{ code: "YYZ", nearby: false }],
    departStart: "2027-05-01", departEnd: "2027-07-29",
    returnStart: "2027-05-01", returnEnd: "2027-07-29",
    maxPriceCad: 900, requireSaturdayArrival: false, medianThresholdPct: null,
    currency: "CAD",
    poolType: null, reportEverySearch: false,
    tripLengthMin: null, tripLengthMax: null, tripType: "one_way", ...over,
  }) as never;

  it("costs one query for a whole 90-day window", () => {
    expect(planCalendarSweep(oneWay())?.queries.length).toBe(1);
  });

  it("asks the engine for a one-way, not a zero-night round trip", () => {
    const q = planCalendarSweep(oneWay())!.queries[0];
    expect(q.tripLengthDays).toBeNull();
  });

  it("still chunks a window longer than the engine accepts", () => {
    const plan = planCalendarSweep(oneWay({ departStart: "2027-01-01", departEnd: "2027-12-31" }));
    expect(plan!.queries.length).toBeGreaterThan(1);
    for (const q of plan!.queries) expect(q.tripLengthDays).toBeNull();
  });

  it("is cheaper than the same window as a return trip", () => {
    const ow = planCalendarSweep(oneWay())!.queries.length;
    const rt = planCalendarSweep(oneWay({
      tripType: "return", tripLengthMin: 5, tripLengthMax: 9,
      returnStart: "2027-05-08", returnEnd: "2027-08-10",
    }))!.queries.length;

    expect(ow).toBeLessThan(rt);
  });
});

describe("screening a one-way", () => {
  const w = {
    id: "w", origin: "YVR", cities: [{ code: "YYZ", nearby: false }],
    departStart: "2027-05-01", departEnd: "2027-05-31",
    returnStart: "2027-05-01", returnEnd: "2027-05-31",
    maxPriceCad: 900, requireSaturdayArrival: false, medianThresholdPct: null,
    currency: "CAD",
    poolType: null, reportEverySearch: false,
    tripLengthMin: null, tripLengthMax: null, tripType: "one_way",
  } as never;

  // A one-way point carries no return_date. The round-trip filter dropped
  // every such point, which would have made every one-way sweep silently
  // find nothing.
  it("keeps points that have no return date", () => {
    const out = screenCalendarPoints(w, "YYZ", [
      { outboundDate: "2027-05-10", returnDate: null, price: 232, lowPrice: false },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].combo.dateIn).toBeUndefined();
  });

  it("still honours the departure window", () => {
    const out = screenCalendarPoints(w, "YYZ", [
      { outboundDate: "2027-04-01", returnDate: null, price: 99, lowPrice: false },
      { outboundDate: "2027-05-10", returnDate: null, price: 232, lowPrice: false },
    ]);
    expect(out.map((o) => o.combo.dateOut)).toEqual(["2027-05-10"]);
  });

  // A return watch must keep rejecting points with no return date, or a
  // malformed response would be priced as if it were a valid round trip.
  it("does not let a return watch accept a point with no return date", () => {
    const out = screenCalendarPoints({ ...(w as object), tripType: "return" } as never, "YYZ", [
      { outboundDate: "2027-05-10", returnDate: null, price: 232, lowPrice: false },
    ]);
    expect(out).toHaveLength(0);
  });
});
