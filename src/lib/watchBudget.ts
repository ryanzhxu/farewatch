import { TICKS_PER_DAY } from "../config";

export interface WeightedWatch {
  id: string;
  weight: number;
  /** SerpApi calls one FULL sweep of this watch costs. */
  poolSize: number;
  /**
   * An absolute ceiling on calls a day, when the owner has set one.
   *
   * Weight cannot say this. Weight is relative, and the allocator hands a
   * watch whatever the others cannot absorb -- with every other watch capped
   * at one sweep a day, the lowest weight still collected 13. "One call a
   * day" is an absolute statement and needs an absolute control.
   */
  maxPerDay?: number | null;
}

/**
 * Splits a tick's SerpApi budget across the active watches.
 *
 * The policy is need-aware, not weight-only. Weight alone is blind to how much
 * a watch can actually use: in production it handed shlok_canada 14 calls/day
 * for a pool of 7 -- two sweeps of the same date pairs -- while ruther_yyz,
 * needing 16, crawled at 2.3 days per sweep. Same budget, worse coverage.
 *
 * "Need" is one full sweep per day, spread over the day's ticks. Allocation is
 * water-filling: hand out the tick proportionally by weight, cap anyone who
 * exceeds their need, then redistribute what they could not use among the
 * rest, repeating until the budget is spent or everyone is satisfied.
 *
 * Weight keeps its meaning where it matters -- who gets squeezed when the
 * watches collectively want more than the budget, and who gets the extra
 * sweeps when they want less. It simply no longer lets a watch reserve
 * capacity it has nothing to spend on.
 */
export function allocateCallsPerTick(
  watches: WeightedWatch[],
  callsPerTick: number,
  tickIndex = 0
): Record<string, number> {
  if (watches.length === 0 || callsPerTick <= 0) return {};

  // Everything below works in CALLS PER DAY, not per tick.
  //
  // It used to divide by TICKS_PER_DAY here and allocate a single tick. Six
  // calls shared between three watches is two each: there is no room in one
  // tick to express "this search gets six times what that one does", so the
  // admin slider moved and nothing changed. A day's 42 calls can hold that
  // ratio; a tick's six cannot. The day is split proportionally first, and
  // the tick takes its slice at the bottom.
  const dailyBudget = callsPerTick * TICKS_PER_DAY;
  // `ceiling` is absolute and `need` is "one full sweep". They are separate
  // because the surplus pass deliberately hands EXTRA sweeps to watches that
  // want them -- which must never apply to a watch the owner has capped.
  const need = watches.map((w) => {
    const ceiling = w.maxPerDay != null ? Math.max(0, w.maxPerDay) : Infinity;
    const poolSize = Math.max(0, w.poolSize);
    return {
      id: w.id,
      weight: Math.max(0, w.weight),
      need: Math.min(poolSize, ceiling),
      ceiling,
      // A ceiling above a full sweep never limits anything, so the watch
      // should behave exactly as an uncapped one -- including absorbing the
      // rounding. Only a ceiling that actually binds makes a watch rigid.
      binding: ceiling < poolSize,
    };
  });
  if (need.every((n) => n.need <= 0)) return {};

  const exact: Record<string, number> = {};
  for (const n of need) exact[n.id] = 0;

  let remaining = dailyBudget;
  let open = need.filter((n) => n.need > 0);

  // Water-filling. Bounded by the number of watches: each pass either spends
  // the budget or saturates at least one watch and removes it.
  while (remaining > 1e-9 && open.length > 0) {
    const weightSum = open.reduce((s, n) => s + n.weight, 0);
    const saturated: string[] = [];
    let spent = 0;

    for (const n of open) {
      // All-zero weights would otherwise divide by zero and starve everyone;
      // fall back to an even split so a malformed weight cannot discard a tick.
      const share = weightSum > 0 ? (remaining * n.weight) / weightSum : remaining / open.length;
      const room = n.need - exact[n.id];
      const give = Math.min(share, room);
      exact[n.id] += give;
      spent += give;
      if (room - give <= 1e-9) saturated.push(n.id);
    }

    remaining -= spent;
    if (spent <= 1e-9) break; // nothing could be placed; avoid spinning
    open = open.filter((n) => !saturated.includes(n.id));
  }

  // Everyone's daily need is met and budget is left over. Spending it on extra
  // sweeps beats letting it expire -- fares move between ticks.
  if (remaining > 1e-9) {
    // Extra sweeps for watches that want them, each clamped to its ceiling --
    // a cap the owner set is not a starting point to be topped up from. The
    // clamp is what enforces that; filtering capped watches out of `takers`
    // first was tried and removed, because no mutation could tell the two
    // apart. Repeated because each pass can fill somebody to their ceiling
    // and leave budget still unplaced.
    let spare = remaining;
    for (let pass = 0; pass < need.length && spare > 1e-9; pass++) {
      const takers = need;
      const weightSum = takers.reduce((s, n) => s + n.weight, 0);
      let placed = 0;
      for (const n of takers) {
        const bias = weightSum > 0 ? n.weight / weightSum : 1 / takers.length;
        const give = Math.min(spare * bias, n.ceiling - exact[n.id]);
        exact[n.id] += give;
        placed += give;
      }
      if (placed <= 1e-9) break;
      spare -= placed;
    }
  }

  // Turning fractional shares into whole calls, without rounding the same
  // watch down every time.
  //
  // Plain largest-remainder rounding is stable: the watch with the smallest
  // share loses the remainder on every tick of every day. Measured
  // 2026-12-08, that gave eight equal watches 1/1/1/1/1/1/0/0 -- the same two
  // zeros forever, while the admin page showed all eight active. The fix is
  // not cleverer arithmetic but a tie-break that moves: see `rotation` below.
  //
  // The base is a plain floor. What moves is the ORDER in which the leftover
  // calls are handed out: see `residual`, which measures how much of a whole
  // call each watch has accumulated since midnight rather than within this
  // tick. A watch owed 0.43 a tick is owed 3.0 by the seventh and overtakes
  // watches that have just been paid, so the small ones surface on their own
  // instead of being permanently outranked.
  // `exact` is now a whole day's calls. A tick takes the slice between where
  // the running total stood at the last tick and where it stands at this one,
  // which keeps the day's proportions whatever the rounding does to any
  // single tick.
  const share = (n: { id: string }, ticks: number) => (exact[n.id] * ticks) / TICKS_PER_DAY;

  const allocation: Record<string, number> = {};
  let allocated = 0;
  for (const n of need) {
    allocation[n.id] = Math.max(0, Math.floor(share(n, tickIndex + 1)) - Math.floor(share(n, tickIndex)));
    allocated += allocation[n.id];
  }

  // Cumulative, not per-tick: the fraction of a call this watch has built up
  // across the day so far. Replacing this with the within-tick fraction makes
  // the ordering constant again and the smallest watch stops being served --
  // caught by "serves the smallest watch on the real schedule".
  const residual = (n: { id: string }) =>
    share(n, tickIndex + 1) - Math.floor(share(n, tickIndex + 1));
  // The last tie-break rotates with the tick. Without it, watches with
  // identical shares -- the ordinary case when nobody's slider has been
  // touched -- settle in array order every single time, and the ones at the
  // end of the list are the ones that always give the call back.
  // Strides by the size of a tick, not by one. Advancing a single place per
  // tick only walks seven positions of the day, so with twelve watches the
  // back half of the list was reached far less often than the front and the
  // day came out triangular -- 1/2/3/4/5/6/6/5/4/3/2/1 for watches that
  // should each have had three or four.
  // A stride that divides the list exactly lands on the same place every
  // tick -- six calls across six watches never rotated at all, which left one
  // of five equally-weighted watches on a single call for the day. Falling
  // back to one guarantees the walk actually moves.
  const stride = Math.max(1, Math.round(callsPerTick));
  const step = need.length > 0 && stride % need.length === 0 ? 1 : stride;
  const rotation = need.length > 0
    ? (((tickIndex * step) % need.length) + need.length) % need.length
    : 0;
  const turn = (id: string) =>
    (need.findIndex((n) => n.id === id) - rotation + need.length) % need.length;
  const byResidual = [...need].sort(
    (a, b) => residual(b) - residual(a) || b.weight - a.weight || turn(a.id) - turn(b.id)
  );

  // Neither fix-up touches a watch the owner capped. Its day plan already
  // sums to exactly the ceiling, so adding would break the promise and
  // removing would quietly give it less than was asked for -- which is how
  // "3 a day" came out as 2. Uncapped watches absorb the rounding instead,
  // and if every watch is capped the remainder simply goes unspent, which is
  // the correct reading of capping everything.
  const flexible = byResidual.filter((n) => !n.binding);
  for (let i = 0; allocated < callsPerTick && i < flexible.length; i++) {
    const n = flexible[i];
    // Even a non-binding ceiling is still a ceiling.
    if (Math.floor(share(n, tickIndex + 1)) + 1 > n.ceiling) continue;
    allocation[n.id] += 1;
    allocated += 1;
  }
  for (let i = flexible.length - 1; allocated > callsPerTick && i >= 0; i--) {
    const n = flexible[i];
    if (allocation[n.id] <= 0) continue;
    allocation[n.id] -= 1;
    allocated -= 1;
  }

  return allocation;
}
