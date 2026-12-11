import { describe, it, expect } from "vitest";
import { TICKS_PER_DAY, CRON_HOURS, tickIndexForHour } from "../config";
import { allocateCallsPerTick } from "./watchBudget";

// poolSize is how many SerpApi calls ONE full sweep of that watch costs.
const w = (id: string, weight: number, poolSize: number) => ({ id, weight, poolSize });
const total = (a: Record<string, number>) => Object.values(a).reduce((s, n) => s + n, 0);

describe("allocateCallsPerTick", () => {
  it("returns {} for no active watches", () => {
    expect(allocateCallsPerTick([], 3)).toEqual({});
  });

  it("gives a single watch the whole tick even when its need is smaller", () => {
    // Leaving budget unspent is worse than re-checking: prices move, and an
    // extra sweep catches a drop sooner.
    expect(allocateCallsPerTick([w("a", 1, 7)], 3)).toEqual({ a: 3 });
  });

  it("splits evenly across equal weights and equal pools", () => {
    expect(allocateCallsPerTick([w("a", 1, 21), w("b", 1, 21), w("c", 1, 21)], 3)).toEqual({ a: 1, b: 1, c: 1 });
  });

  it("stops a small-pool watch from hoarding budget it cannot use", () => {
    // THE production case. shlok_canada (weight 3) needs only 7 calls for a
    // full sweep; ruther_yyz (weight 1) needs 16. Weight-only allocation gave
    // shlok 14 calls/day -- two sweeps of the same 7 date pairs -- while
    // ruther crawled at 2.3 days per sweep. Need-aware allocation gives shlok
    // exactly its 7 and hands the surplus to ruther.
    const a = allocateCallsPerTick([w("shlok", 3, 7), w("ruther", 1, 16)], 3);
    expect(a).toEqual({ shlok: 1, ruther: 2 });
    expect(a.shlok * 7).toBe(7);    // calls/day == one full sweep, no more
    expect(a.ruther * 7).toBe(14);  // 16-call sweep now completes in ~1.1 days
  });

  it("serves higher weight first when demand exceeds the budget", () => {
    // Both want the whole tick; weight decides who is squeezed.
    const a = allocateCallsPerTick([w("low", 1, 70), w("high", 5, 70)], 3);
    expect(a.high).toBeGreaterThan(a.low);
    expect(total(a)).toBe(3);
  });

  it("hands surplus beyond everyone's need to the heaviest watch", () => {
    // Needs are 1/tick each (7-call pools), so 1 call is spare.
    const a = allocateCallsPerTick([w("a", 1, 7), w("b", 9, 7)], 3);
    expect(total(a)).toBe(3);
    expect(a.b).toBe(2);
    expect(a.a).toBe(1);
  });

  // THE production case, 2026-12-06. Three active watches, 21 calls/day:
  // ruther_yyz needs 16 calls a sweep, shlok 7, the fly-for-fun watch 3.
  // Water-filling plus largest-remainder handed ruther 14/day, shlok 7 and
  // the small one ZERO -- not "slower", but never. A watch that never runs is
  // worse than every watch running late, because the owner cannot tell it
  // apart from a watch that is running and finding nothing.
  // Rewritten 2026-12-08. This used to demand that every watch be served on
  // every TICK, which was enforced by a floor that overwrote the weighted
  // result with "one each plus a share of what is left" -- so at six watches
  // on a six-call tick there was nothing left and weight did nothing at all.
  //
  // The guarantee that actually matters is the one the old comment gave as
  // its reason: the owner must never be unable to tell a watch that is
  // running from one that is silently skipped. A day is the unit for that,
  // not a tick, and the rotating tie-break provides it without flattening
  // anything.
  it("never starves a watch that still has need, across a day", () => {
    const watches = [w("ruther", 1, 16), w("shlok", 3, 7), w("fun", 1, 3)];
    const total_: Record<string, number> = { ruther: 0, shlok: 0, fun: 0 };

    for (let tick = 0; tick < TICKS_PER_DAY; tick++) {
      const a = allocateCallsPerTick(watches, 3, tick);
      expect(total(a)).toBe(3);
      for (const [id, n] of Object.entries(a)) total_[id] += n;
    }

    expect(total_.ruther).toBeGreaterThan(0);
    expect(total_.shlok).toBeGreaterThan(0);
    expect(total_.fun).toBeGreaterThan(0);
  });

  it("still gives the heavier watch more once everyone has one", () => {
    const a = allocateCallsPerTick([w("big", 1, 70), w("small", 1, 7)], 3);

    expect(a.small).toBeGreaterThan(0);
    expect(a.big).toBeGreaterThan(a.small);
  });

  // The floor cannot invent budget. With fewer calls than watches, somebody
  // must wait -- but it must be weight that decides, not a rounding artefact.
  it("gives the budget to the heaviest when there are fewer calls than watches", () => {
    const a = allocateCallsPerTick([w("a", 1, 21), w("b", 1, 21), w("c", 9, 21), w("d", 1, 21)], 2);

    expect(total(a)).toBe(2);
    expect(a.c).toBeGreaterThan(0);
  });

  it("always allocates exactly the tick's budget", () => {
    for (const watches of [
      [w("a", 1, 5)],
      [w("a", 2, 300), w("b", 1, 1)],
      [w("a", 1, 9), w("b", 1, 9), w("c", 1, 9), w("d", 1, 9)],
    ]) {
      expect(total(allocateCallsPerTick(watches, 3))).toBe(3);
    }
  });

  it("gives nothing to a watch with an empty pool", () => {
    const a = allocateCallsPerTick([w("empty", 9, 0), w("real", 1, 21)], 3);
    expect(a.empty ?? 0).toBe(0);
    expect(a.real).toBe(3);
  });

  it("still serves a weight-0 watch rather than discarding the whole tick", () => {
    // A malformed API call can bypass the form's min=1. The old allocator
    // divided by total weight and returned {} here, starving every watch
    // including the well-formed ones. Need drives allocation now, so weight 0
    // only means "last in line".
    const a = allocateCallsPerTick([w("a", 0, 21), w("b", 0, 21)], 3);
    expect(total(a)).toBe(3);
  });
});

/**
 * Measured 2026-12-08, before this existed: eight watches of equal weight on a
 * six-call tick produced 1/1/1/1/1/1/0/0 -- and the SAME two zeros on every
 * tick, because largest-remainder rounding is stable. Two subscribers would
 * have been permanently unsearched while the admin page showed them active.
 *
 * The per-tick floor that was meant to prevent this only applies while there
 * is a call for every watch, so it switched itself off at exactly the point
 * the problem starts.
 */
describe("sharing a day between more watches than a tick has calls", () => {
  const many = (n: number, weight = 1, poolSize = 16) =>
    Array.from({ length: n }, (_, i) => ({ id: `w${i}`, weight, poolSize }));

  const overADay = (watches: ReturnType<typeof many>, callsPerTick: number) => {
    const total: Record<string, number> = {};
    for (const w of watches) total[w.id] = 0;
    for (let tick = 0; tick < TICKS_PER_DAY; tick++) {
      const a = allocateCallsPerTick(watches, callsPerTick, tick);
      for (const [id, n] of Object.entries(a)) total[id] += n;
    }
    return total;
  };

  it("searches every watch at least once a day", () => {
    const got = overADay(many(8), 6);
    expect(Object.values(got).every((n) => n > 0)).toBe(true);
  });

  it("does not hand the same watches zero on every tick", () => {
    const watches = many(8);
    const first = allocateCallsPerTick(watches, 6, 0);
    const later = allocateCallsPerTick(watches, 6, 3);

    const zerosAt = (a: Record<string, number>) =>
      Object.entries(a).filter(([, n]) => n === 0).map(([id]) => id).sort().join(",");
    expect(zerosAt(first)).not.toBe(zerosAt(later));
  });

  it("still spends exactly the tick's budget", () => {
    for (let tick = 0; tick < TICKS_PER_DAY; tick++) {
      const a = allocateCallsPerTick(many(8), 6, tick);
      expect(Object.values(a).reduce((s, n) => s + n, 0)).toBe(6);
    }
  });

  it("gives the same answer twice for the same tick", () => {
    const watches = many(8);
    expect(allocateCallsPerTick(watches, 6, 2)).toEqual(allocateCallsPerTick(watches, 6, 2));
  });

  // Weight is the whole point of a slider: turning one up has to visibly move
  // calls away from the others over a day.
  it("lets weight decide who gets more across the day", () => {
    const even = overADay(many(8), 6);
    const tilted = overADay(
      many(8).map((w, i) => (i === 0 ? { ...w, weight: 6 } : w)), 6);

    expect(tilted.w0).toBeGreaterThan(even.w0);
    expect(tilted.w7).toBeLessThanOrEqual(even.w7);
    // and still never starves the one that lost
    expect(tilted.w7).toBeGreaterThan(0);
  });

  it("never gives a watch more than it can spend in a day", () => {
    const got = overADay(many(4, 1, 7), 6);
    for (const n of Object.values(got)) expect(n).toBeLessThanOrEqual(7 * 2);
  });
});

// The allocator carries fractional shares forward between ticks, so it needs
// a consecutive ordinal. The runner originally handed it the clock hour --
// 0, 3, 7, 10 -- and the gaps skipped the credit the smallest watch was
// accumulating, which the tests missed because they counted 0..6 themselves.
describe("which tick of the day it is", () => {
  it("numbers the cron hours consecutively", () => {
    expect(CRON_HOURS.map(tickIndexForHour)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it("counts an off-schedule run as the tick it follows", () => {
    expect(tickIndexForHour(5)).toBe(1);   // after 03:00, before 07:00
    expect(tickIndexForHour(23)).toBe(6);  // after the last fire
  });

  it("serves the smallest watch on the real schedule, not just on 0..6", () => {
    const watches = [w("ruther", 1, 16), w("shlok", 3, 7), w("fun", 1, 3)];
    const total_: Record<string, number> = { ruther: 0, shlok: 0, fun: 0 };

    for (const hour of CRON_HOURS) {
      const a = allocateCallsPerTick(watches, 3, tickIndexForHour(hour));
      for (const [id, n] of Object.entries(a)) total_[id] += n;
    }

    expect(total_.fun).toBeGreaterThan(0);
  });
});

// Equal sliders must mean equal service. The rotation is what delivers this,
// and it is easy to break: a stride that divides the watch count exactly
// lands on the same watches every tick, which produced 1/2/3/4/5/6/6/5/4/3/2/1
// across twelve identical watches before the stride was guarded.
describe("watches nobody has touched the slider on", () => {
  const overADay = (n: number) => {
    const watches = Array.from({ length: n }, (_, i) => w(`w${i}`, 1, 16));
    const total_: Record<string, number> = {};
    for (const x of watches) total_[x.id] = 0;
    for (const hour of CRON_HOURS) {
      const a = allocateCallsPerTick(watches, 6, tickIndexForHour(hour));
      for (const [id, got] of Object.entries(a)) total_[id] += got;
    }
    return Object.values(total_);
  };

  for (const n of [4, 6, 8, 12, 20]) {
    it(`splits the day evenly between ${n} of them`, () => {
      const got = overADay(n);
      expect(Math.max(...got) - Math.min(...got)).toBeLessThanOrEqual(1);
      expect(got.reduce((s, x) => s + x, 0)).toBe(6 * CRON_HOURS.length);
    });
  }
});

// One slider pushed up must not quietly flatten the rest against each other.
// A stride that divides the watch count exactly stops the rotation moving,
// and five equally-weighted watches beside one heavy one came out 7/7/7/6/1.
describe("one slider up, the rest untouched", () => {
  it("leaves the untouched watches sharing what is left evenly", () => {
    const watches = [w("heavy", 6, 16), ...Array.from({ length: 5 }, (_, i) => w(`w${i}`, 1, 16))];
    const total_: Record<string, number> = {};
    for (const x of watches) total_[x.id] = 0;
    for (const hour of CRON_HOURS) {
      const a = allocateCallsPerTick(watches, 6, tickIndexForHour(hour));
      for (const [id, got] of Object.entries(a)) total_[id] += got;
    }

    const rest = Object.entries(total_).filter(([id]) => id !== "heavy").map(([, n]) => n);
    expect(total_.heavy).toBeGreaterThan(Math.max(...rest));
    expect(Math.min(...rest)).toBeGreaterThan(2);
    expect(Math.max(...rest) - Math.min(...rest)).toBeLessThanOrEqual(3);
  });
});

/**
 * Reported 2026-12-09: moving one card's slider changed nobody's numbers.
 *
 * Not a UI fault. Allocation was computed per TICK, and six calls shared
 * between three to six watches is about one each -- there is no room in a
 * tick to express "this one gets six times as much". Weight has to be
 * applied to the day's whole budget and then sliced across the ticks.
 */
describe("a slider that actually moves calls", () => {
  const LIVE = { ruther: 16, shlok: 7, fun: 21 };

  const day = (pools: Record<string, number>, weights: Record<string, number> = {}) => {
    const watches = Object.entries(pools).map(([id, poolSize]) =>
      w(id, weights[id] ?? 1, poolSize));
    const total: Record<string, number> = {};
    for (const x of watches) total[x.id] = 0;
    for (const hour of CRON_HOURS) {
      const a = allocateCallsPerTick(watches, 6, tickIndexForHour(hour));
      for (const [id, n] of Object.entries(a)) total[id] += n;
    }
    return total;
  };

  // `fun` wants 21 a day and the budget cannot stretch to it, so it is the
  // one with room to gain. `ruther` is not: at 16 it already receives every
  // call it can spend, and no slider can conjure a seventeenth.
  it("gives a squeezed watch more when its slider goes up", () => {
    const even = day(LIVE);
    const tilted = day(LIVE, { fun: 6 });

    expect(tilted.fun).toBeGreaterThan(even.fun);
  });

  it("takes that from the others", () => {
    const even = day(LIVE);
    const tilted = day(LIVE, { fun: 6 });

    expect(tilted.ruther + tilted.shlok).toBeLessThan(even.ruther + even.shlok);
  });

  // The ceiling the admin page has to be honest about: one full sweep a day
  // is all a search can use, so a slider under a satisfied watch does
  // nothing, and the card must say so rather than pretend.
  it("cannot give a watch more than one sweep a day", () => {
    const even = day(LIVE);
    const tilted = day(LIVE, { ruther: 6 });

    expect(even.ruther).toBe(LIVE.ruther);
    expect(tilted.ruther).toBe(LIVE.ruther);
  });

  it("still spends the whole day", () => {
    const cases: Record<string, number>[] = [{}, { ruther: 6 }, { fun: 4, shlok: 2 }];
    for (const weights of cases) {
      const got = day(LIVE, weights);
      expect(Object.values(got).reduce((s, n) => s + n, 0)).toBe(6 * CRON_HOURS.length);
    }
  });

  it("works with more watches than a tick has calls", () => {
    const many = { ...LIVE, holiday: 8, china: 6, extra: 9, more: 4 };
    const even = day(many);
    const tilted = day(many, { holiday: 6 });

    expect(tilted.holiday).toBeGreaterThan(even.holiday);
    expect(Object.values(tilted).every((n) => n > 0)).toBe(true);
  });

  // Still never worth handing a watch more than it can spend.
  it("does not give a watch more than about one sweep a day", () => {
    const got = day(LIVE, { shlok: 6 });
    expect(got.shlok).toBeLessThanOrEqual(LIVE.shlok * 2);
  });
});

/**
 * A ceiling, asked for on 2026-12-09: "lower ruther's to 1 call per day".
 *
 * Weight could not express it. Weight is relative, and the allocator hands a
 * watch whatever the others cannot absorb -- with everyone else capped at one
 * full sweep a day, ruther still collected 13 at the lowest setting. A number
 * of calls a day is an absolute statement and needs an absolute control.
 */
describe("a hard ceiling on one watch", () => {
  const LIVE = [w("ruther", 1, 16), w("shlok", 1, 7), w("fun", 5, 3), w("china", 6, 12)];

  const day = (watches: typeof LIVE) => {
    const total: Record<string, number> = {};
    for (const x of watches) total[x.id] = 0;
    for (const hour of CRON_HOURS) {
      const a = allocateCallsPerTick(watches, 6, tickIndexForHour(hour));
      for (const [id, n] of Object.entries(a)) total[id] += n;
    }
    return total;
  };

  it("holds a watch to the number of calls it was given", () => {
    const capped = day(LIVE.map((x) => (x.id === "ruther" ? { ...x, maxPerDay: 1 } : x)));
    expect(capped.ruther).toBe(1);
  });

  it("holds two of them at once", () => {
    const capped = day(LIVE.map((x) =>
      x.id === "ruther" ? { ...x, maxPerDay: 1 } : x.id === "shlok" ? { ...x, maxPerDay: 3 } : x));

    expect(capped.ruther).toBe(1);
    expect(capped.shlok).toBe(3);
  });

  it("gives what they released to the watches that can use it", () => {
    const before = day(LIVE);
    const after = day(LIVE.map((x) =>
      x.id === "ruther" ? { ...x, maxPerDay: 1 } : x.id === "shlok" ? { ...x, maxPerDay: 3 } : x));

    expect(after.china + after.fun).toBeGreaterThan(before.china + before.fun);
  });

  it("leaves an uncapped watch exactly as it was", () => {
    const before = day(LIVE);
    const after = day(LIVE.map((x) => (x.id === "ruther" ? { ...x, maxPerDay: 99 } : x)));

    // A ceiling above what it could ever use is not a change.
    expect(after.ruther).toBe(before.ruther);
  });

  it("never spends more of the day than there is", () => {
    const capped = day(LIVE.map((x) => ({ ...x, maxPerDay: 2 })));
    expect(Object.values(capped).reduce((s, n) => s + n, 0)).toBeLessThanOrEqual(6 * CRON_HOURS.length);
  });
});

/**
 * Found in production on 2026-12-11, with eleven watches live.
 *
 * Four small one-way legs -- each wanting one or two calls a day -- were
 * allocated nothing at all, every tick, all day, while the admin page showed
 * them Active. The rotating tie-break fixed the case where watches are alike;
 * this is the case where a few tiny ones sit beside several large ones, and
 * the large ones' whole-number slices consume every tick before the small
 * ones' fractions ever round up.
 *
 * The guarantee is per DAY and deliberately modest: one call. A watch wanting
 * one call a day and getting one is complete; a watch wanting sixteen and
 * getting one is slow, which is an honest answer to an oversubscribed budget.
 * Nothing is an honest answer to neither.
 */
describe("a few small watches beside several large ones", () => {
  const FLEET = [
    w("chinaNY", 6, 15), w("gz", 3, 9), w("hunt", 5, 6), w("us", 4, 4),
    w("fun", 5, 3), { ...w("shlok", 1, 7), maxPerDay: 3 },
    { ...w("ruther", 1, 16), maxPerDay: 1 },
    w("jpA", 3, 2), w("jpB1", 3, 1), w("jpB2", 3, 1), w("jpC", 3, 1),
  ];

  const day = (watches: typeof FLEET) => {
    const total: Record<string, number> = {};
    for (const x of watches) total[x.id] = 0;
    for (const hour of CRON_HOURS) {
      const a = allocateCallsPerTick(watches, 6, tickIndexForHour(hour));
      for (const [id, n] of Object.entries(a)) total[id] += n;
    }
    return total;
  };

  it("searches every one of them at least once a day", () => {
    const got = day(FLEET);
    const starved = Object.entries(got).filter(([, n]) => n === 0).map(([id]) => id);
    expect(starved).toEqual([]);
  });

  it("still spends the whole day", () => {
    const got = day(FLEET);
    expect(Object.values(got).reduce((s, n) => s + n, 0)).toBe(6 * CRON_HOURS.length);
  });

  // A ceiling is a maximum, not a promise of delivery: at weight 1 among
  // eleven watches, shlok is squeezed below its cap and that is correct.
  it("still honours a ceiling as a maximum", () => {
    const got = day(FLEET);
    expect(got.ruther).toBeLessThanOrEqual(1);
    expect(got.shlok).toBeLessThanOrEqual(3);
  });

  it("still gives the heaviest watch the most", () => {
    const got = day(FLEET);
    expect(got.chinaNY).toBeGreaterThan(got.jpA);
  });

  // Below one call per watch per day there is nothing to promise.
  it("says nothing it cannot keep when there are more watches than calls", () => {
    const many = Array.from({ length: 50 }, (_, i) => w(`w${i}`, 1, 4));
    const got = day(many);
    expect(Object.values(got).reduce((s, n) => s + n, 0)).toBe(6 * CRON_HOURS.length);
  });
});

// Spreading is the point of a timetable rather than a queue: a watch with
// several calls a day should check morning and evening, not fire them all
// into one tick and then go quiet for twenty hours.
describe("when in the day a watch's calls happen", () => {
  it("does not bunch one watch's day into a single tick", () => {
    const watches = [w("big", 6, 14), w("small", 1, 7)];
    const ticksUsed = CRON_HOURS.filter((hour) =>
      (allocateCallsPerTick(watches, 6, tickIndexForHour(hour)).big ?? 0) > 0);

    expect(ticksUsed.length).toBeGreaterThan(1);
  });

  it("spreads a two-call day across two different ticks", () => {
    const watches = [w("tiny", 3, 2), w("big", 3, 40)];
    const ticksUsed = CRON_HOURS.filter((hour) =>
      (allocateCallsPerTick(watches, 6, tickIndexForHour(hour)).tiny ?? 0) > 0);

    expect(ticksUsed.length).toBe(2);
  });
});
