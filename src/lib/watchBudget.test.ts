import { describe, it, expect } from "vitest";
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
  it("never starves a watch that still has need, when there is a call for each", () => {
    const a = allocateCallsPerTick([w("ruther", 1, 16), w("shlok", 3, 7), w("fun", 1, 3)], 3);

    expect(a.ruther).toBeGreaterThan(0);
    expect(a.shlok).toBeGreaterThan(0);
    expect(a.fun).toBeGreaterThan(0);
    expect(total(a)).toBe(3);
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
