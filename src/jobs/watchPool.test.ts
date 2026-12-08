import { describe, it, expect } from "vitest";
import { buildSimplePool, buildWeekendPool, isDealHit, appliesGoogleLowSignal, comboKey, shareableCombos, simplePoolSize, type NormalizedWatch } from "./watchPool";

function baseWatch(overrides: Partial<NormalizedWatch>): NormalizedWatch {
  return {
    id: "w1",
    origin: "YVR",
    cities: [{ code: "YYZ", nearby: false }],
    departStart: "2026-12-19",
    departEnd: "2026-12-20",
    returnStart: "2027-01-04",
    returnEnd: "2027-01-05",
    maxPriceCad: 350,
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

describe("buildSimplePool", () => {
  it("produces the full depart x return x city cross-product", () => {
    const watch = baseWatch({});
    const pool = buildSimplePool(watch);
    expect(pool).toHaveLength(2 /*depart*/ * 2 /*return*/ * 1 /*city*/);
  });

  it("crosses every city in a multi-city watch", () => {
    const watch = baseWatch({ cities: [{ code: "YYZ", nearby: false }, { code: "LAS", nearby: true }] });
    const pool = buildSimplePool(watch);
    expect(pool).toHaveLength(2 * 2 * 2);
  });
});

describe("buildWeekendPool", () => {
  it("bounds regular-pool Fridays to the watch's own departStart/departEnd window", () => {
    // Dec 7, 2026 is a Monday; the next two Fridays are Dec 11 and Dec 18, 2026.
    const watch = baseWatch({
      poolType: "regular",
      cities: [{ code: "YYZ", nearby: false }],
      departStart: "2026-12-07",
      departEnd: "2026-12-18",
    });
    const pool = buildWeekendPool(watch, new Date("2026-12-07T00:00:00Z"));
    expect(pool).toHaveLength(2); // 2 Fridays x 1 far city x 1 variant each
    expect(pool.every((c) => c.dateOut === "2026-12-11" || c.dateOut === "2026-12-18")).toBe(true);
  });

  it("generates both Friday and Saturday-departure variants for a nearby city, only Friday for a far one", () => {
    const watch = baseWatch({
      poolType: "regular",
      cities: [{ code: "LAS", nearby: true }, { code: "BOS", nearby: false }],
      departStart: "2026-12-07",
      departEnd: "2026-12-11",
    });
    const pool = buildWeekendPool(watch, new Date("2026-12-07T00:00:00Z"));
    const lasCombos = pool.filter((c) => c.destination === "LAS");
    const bosCombos = pool.filter((c) => c.destination === "BOS");
    expect(lasCombos).toHaveLength(2);
    expect(lasCombos.some((c) => c.saturdayDepartureVariant === true)).toBe(true);
    expect(lasCombos.some((c) => !c.saturdayDepartureVariant)).toBe(true);
    expect(bosCombos).toHaveLength(1);
    expect(bosCombos[0].saturdayDepartureVariant).toBeFalsy();
  });

  it("covers long weekends in both the start year and the end year of a window spanning a new year", () => {
    // Regression for LONG_WEEKEND_LOOKAHEAD_MONTHS: computeUpcomingLongWeekends
    // only enumerates the FIRST and LAST calendar year in [now, now+monthsAhead] --
    // a >12-month lookahead would skip 2027 entirely and miss New Year's.
    const watch = baseWatch({
      poolType: "priority",
      cities: [{ code: "YYZ", nearby: false }],
      departStart: "2026-11-20",
      departEnd: "2027-01-27",
    });
    const pool = buildWeekendPool(watch, new Date("2026-11-20T00:00:00Z"));
    const departDates = pool.map((c) => c.dateOut);
    expect(departDates).toContain("2026-12-24"); // Christmas
    expect(departDates).toContain("2026-12-31"); // New Year's (depart New Year's Eve)
  });

  it(
    "terminates instead of hanging on a malformed departStart (an invalid Date's getUTCDay() is NaN, never === 5)",
    () => {
      const watch = baseWatch({ poolType: "regular", departStart: "not-a-date", departEnd: "2026-12-20" });
      const pool = buildWeekendPool(watch, new Date("2026-12-07T00:00:00Z"));
      expect(Array.isArray(pool)).toBe(true);
    },
    1000
  );
});

describe("isDealHit", () => {
  it("is a hit when price is at or under the flat cap, with no median available", () => {
    expect(isDealHit(300, { maxPriceCad: 350, medianThresholdPct: null }, null, false)).toBe(true);
  });
  it("is not a hit when price is over the cap and there's no median or Google-low signal", () => {
    expect(isDealHit(400, { maxPriceCad: 350, medianThresholdPct: null }, null, false)).toBe(false);
  });
  it("is a hit when median threshold is met even above the flat cap", () => {
    expect(isDealHit(380, { maxPriceCad: 350, medianThresholdPct: 0.3 }, 600, false)).toBe(true); // 380 is 36.7% below 600
  });
  it("is a hit when Google flags the price low, even above the cap and median threshold", () => {
    expect(isDealHit(500, { maxPriceCad: 350, medianThresholdPct: 0.3 }, 600, true)).toBe(true);
  });
  it("is not a hit for a median-based watch when no rolling median exists yet, even over cap, with no Google-low signal", () => {
    expect(isDealHit(400, { maxPriceCad: 350, medianThresholdPct: 0.3 }, null, false)).toBe(false);
  });
  it("still falls back to the flat cap for a median-based watch when no rolling median exists yet", () => {
    expect(isDealHit(300, { maxPriceCad: 350, medianThresholdPct: 0.3 }, null, false)).toBe(true);
  });
});

describe("appliesGoogleLowSignal", () => {
  it("applies the signal for advanced (pool-type) watches", () => {
    expect(appliesGoogleLowSignal("priority", "low")).toBe(true);
    expect(appliesGoogleLowSignal("regular", "low")).toBe(true);
  });
  it("never applies the signal for a simple watch, even when Google flags the price low", () => {
    expect(appliesGoogleLowSignal(null, "low")).toBe(false);
  });
  it("is false when Google's price level isn't low", () => {
    expect(appliesGoogleLowSignal("priority", "typical")).toBe(false);
    expect(appliesGoogleLowSignal("priority", undefined)).toBe(false);
  });
});

describe("comboKey", () => {
  it("is identical for two watches wanting the same route and dates", () => {
    const ruther = buildSimplePool(baseWatch({ id: "ruther" }))[0];
    const shlok = buildSimplePool(baseWatch({ id: "shlok" }))[0];
    expect(comboKey(ruther)).toBe(comboKey(shlok));
  });

  it("distinguishes combos that differ only by return date", () => {
    const pool = buildSimplePool(baseWatch({}));
    const sameDepart = pool.filter((c) => c.dateOut === pool[0].dateOut);
    expect(comboKey(sameDepart[0])).not.toBe(comboKey(sameDepart[1]));
  });
});

describe("shareableCombos", () => {
  const pool = buildSimplePool(baseWatch({ id: "shlok" }));

  it("returns a combo another watch already searched this tick", () => {
    const searched = new Set([comboKey(pool[2])]);
    const shared = shareableCombos(pool, searched, new Set());
    expect(shared.map(comboKey)).toEqual([comboKey(pool[2])]);
  });

  it("excludes the searches this watch paid for itself", () => {
    const searched = new Set([comboKey(pool[0]), comboKey(pool[1])]);
    const own = new Set([comboKey(pool[0])]);
    const shared = shareableCombos(pool, searched, own);
    expect(shared.map(comboKey)).toEqual([comboKey(pool[1])]);
  });

  it("excludes searches that are not in this watch's pool", () => {
    const shared = shareableCombos(pool, new Set(["YVR:YUL:2026-12-19:2027-01-04"]), new Set());
    expect(shared).toEqual([]);
  });
});

describe("simplePoolSize", () => {
  it("matches buildSimplePool's length without building it", () => {
    for (const w of [
      baseWatch({}),
      baseWatch({ cities: [{ code: "YYZ", nearby: false }, { code: "LAS", nearby: true }] }),
      baseWatch({ departStart: "2026-12-19", departEnd: "2026-12-26", returnStart: "2027-01-04", returnEnd: "2027-01-12" }),
      baseWatch({ departStart: "2027-01-01", departEnd: "2027-01-30", returnStart: "2027-03-01", returnEnd: "2027-03-30" }),
    ]) {
      expect(simplePoolSize(w)).toBe(buildSimplePool(w).length);
    }
  });

  it("is zero when a date window is inverted, as buildSimplePool is", () => {
    const w = baseWatch({ departStart: "2027-03-10", departEnd: "2027-03-01" });
    expect(simplePoolSize(w)).toBe(buildSimplePool(w).length);
  });
});
