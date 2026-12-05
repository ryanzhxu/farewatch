import { describe, it, expect } from "vitest";
import { planCalendarSweep, screenCalendarPoints, sweepStrategy, pickCalendarCandidate, sweepCallCost, type CalendarPricePoint } from "./calendarPlan";
import type { NormalizedWatch } from "./watchPool";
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
    requireSaturdayArrival: false,
    medianThresholdPct: null,
    poolType: null,
    reportEverySearch: false,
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

  it.each(["regular", "priority"] as const)("declines a %s pool-type watch", (poolType) => {
    // "Weekend trip scan" / "Long weekend scan" build their combos through
    // buildWeekendPool, which picks specific Friday/Saturday/long-weekend date
    // pairs and carries saturdayDepartureVariant. That is not a cartesian
    // product and does not reduce to one fixed trip length, so screening must
    // leave these on the existing path entirely.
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
    expect(Math.min(...plan!.queries.map((q) => q.tripLengthDays))).toBe(1);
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
    ["Weekend trip scan", { departStart: "2026-11-21", departEnd: "2027-01-27", returnStart: "2026-11-21", returnEnd: "2027-01-27", poolType: "regular" as const }],
  ])("leaves %s on the direct path even with screening on", (_name, shape) => {
    // Three of the four production watches are unaffected: shlok_canada ties
    // on cost (single dates), and the two weekend scans use buildWeekendPool,
    // which does not reduce to a fixed trip length.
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
    expect(sweepCallCost(baseWatch({ poolType: "regular" }), true, poolSize)).toBe(72);
  });
});
