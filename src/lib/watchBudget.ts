import { TICKS_PER_DAY } from "../config";

export interface WeightedWatch {
  id: string;
  weight: number;
  /** SerpApi calls one FULL sweep of this watch costs. */
  poolSize: number;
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
export function allocateCallsPerTick(watches: WeightedWatch[], callsPerTick: number): Record<string, number> {
  if (watches.length === 0 || callsPerTick <= 0) return {};

  const need = watches.map((w) => ({
    id: w.id,
    weight: Math.max(0, w.weight),
    need: Math.max(0, w.poolSize) / TICKS_PER_DAY,
  }));
  if (need.every((n) => n.need <= 0)) return {};

  const exact: Record<string, number> = {};
  for (const n of need) exact[n.id] = 0;

  let remaining = callsPerTick;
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
    const weightSum = need.reduce((s, n) => s + n.weight, 0);
    for (const n of need) {
      const bias = weightSum > 0 ? n.weight / weightSum : 1 / need.length;
      exact[n.id] += remaining * bias;
    }
  }

  // Largest remainder, so the integers sum to exactly callsPerTick.
  const allocation: Record<string, number> = {};
  let allocated = 0;
  for (const n of need) {
    allocation[n.id] = Math.floor(exact[n.id]);
    allocated += allocation[n.id];
  }
  const leftovers = need
    .map((n, i) => ({ id: n.id, frac: exact[n.id] - Math.floor(exact[n.id]), weight: n.weight, i }))
    .sort((a, b) => b.frac - a.frac || b.weight - a.weight || a.i - b.i);
  for (let i = 0; i < callsPerTick - allocated && i < leftovers.length; i++) {
    allocation[leftovers[i].id] += 1;
  }
  return allocation;
}
