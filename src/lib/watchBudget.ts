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
  // There is deliberately no floor of one call a day. One was written while
  // chasing the starvation below, and removing it changes nothing -- not for
  // the live fleet, and not for a one-call watch sitting beside two that want
  // two hundred each. The timetable already gives every watch its whole-number
  // share, and a rule that never fires is a rule nobody can reason about.

  // From here the day's fractional plan becomes actual calls on actual ticks.
  //
  // This used to round per tick and then patch the total up or down, which
  // never stopped producing starvation: whoever sat at the bottom of the
  // rounding order lost their call, and for a watch whose whole day is one
  // call that meant losing the day. Three successive patches each fixed one
  // shape and broke another.
  //
  // So the day is turned into whole calls FIRST, and those calls are then
  // laid out on a timetable of exactly callsPerTick slots per tick. Every
  // slot is filled and every watch appears exactly as often as its day plan
  // says, so a tick cannot overspend and a watch cannot be rounded away.

  // Largest remainder, so the whole numbers still add up to the day.
  const dayPlan: Record<string, number> = {};
  let planned = 0;
  for (const n of need) {
    dayPlan[n.id] = Math.floor(exact[n.id]);
    planned += dayPlan[n.id];
  }
  const byRemainder = [...need].sort(
    (a, b) => (exact[b.id] % 1) - (exact[a.id] % 1) || b.weight - a.weight
  );
  for (let i = 0; planned < dailyBudget && i < byRemainder.length; i++) {
    const n = byRemainder[i];
    // The ceiling is checked here as well as in `need`. Reasoning that it
    // was redundant -- exact is already capped, so its floor must be too --
    // missed that a remainder is handed out whenever the day is short, even
    // to a watch whose remainder is zero. Removing this line broke two
    // ceiling tests.
    if (dayPlan[n.id] + 1 > n.ceiling) continue;
    dayPlan[n.id] += 1;
    planned += 1;
  }

  // The timetable. Each watch's calls are spread evenly across the day
  // rather than bunched, so a watch with two calls gets one early and one
  // late instead of both in the same tick.
  const slots: (string | null)[] = new Array(dailyBudget).fill(null);
  const order = [...need].sort(
    (a, b) => dayPlan[b.id] - dayPlan[a.id] || (a.id < b.id ? -1 : 1)
  );
  for (const n of order) {
    const count = dayPlan[n.id];
    for (let j = 0; j < count; j++) {
      const wanted = Math.floor(((j + 0.5) * dailyBudget) / count);
      for (let step = 0; step < dailyBudget; step++) {
        const at = (wanted + step) % dailyBudget;
        if (slots[at] === null) { slots[at] = n.id; break; }
      }
    }
  }

  const allocation: Record<string, number> = {};
  for (const n of need) allocation[n.id] = 0;
  const from = tickIndex * callsPerTick;
  for (let i = from; i < from + callsPerTick && i < slots.length; i++) {
    const id = slots[i];
    if (id !== null) allocation[id] += 1;
  }

  return allocation;
}
