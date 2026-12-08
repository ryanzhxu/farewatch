import { addDays, toDateString } from "../lib/dates";
import type { NormalizedWatch, WatchCombo } from "./watchPool";

// One date pair priced by the calendar engine. `lowPrice` is the engine's own
// low_price flag -- true when within 5% of the lowest in the requested range.
// There is no itinerary here and no price_insights; that is what the stage-two
// google_flights call is for.
export interface CalendarPricePoint {
  outboundDate: string;
  /** null or absent on a one-way: the engine returns outbound_date and price only. */
  returnDate?: string | null;
  price: number;
  lowPrice: boolean;
}

export interface ScreenedCombo {
  combo: WatchCombo;
  price: number;
  lowPrice: boolean;
}

export interface CalendarQuery {
  origin: string;
  destination: string;
  rangeStart: string;
  rangeEnd: string;
  /** null for a one-way: the engine is asked for type=2 with no round_trip_days. */
  tripLengthDays: number | null;
  /** What the engine should quote in. Absent means CAD. */
  currency?: string;
}

export interface CalendarPlan {
  queries: CalendarQuery[];
}

// Measured against the live engine 2026-12-03: a 180-day range returns 180
// priced points for one search, while 210 and 270 return nothing and still
// bill. The true wall sits somewhere in 181-209 and was left unnarrowed to
// preserve quota, so 180 is the proven-safe maximum rather than a guess.
export const MAX_CALENDAR_RANGE_DAYS = 180;

// Friday -> Sunday, and the nearby-city Saturday -> Sunday variant. These
// mirror buildWeekendPool's pushCityVariants; the membership screen keeps them
// honest if that ever changes.
const WEEKEND_TRIP_DAYS = 2;
const SATURDAY_VARIANT_DAYS = 1;

function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

function chunkDepartureWindow(start: string, end: string): { start: string; end: string }[] {
  const chunks: { start: string; end: string }[] = [];
  let cursor = start;
  while (daysBetween(cursor, end) >= 0) {
    const remaining = daysBetween(cursor, end) + 1;
    const take = Math.min(remaining, MAX_CALENDAR_RANGE_DAYS);
    const chunkEnd = toDateString(addDays(new Date(`${cursor}T00:00:00Z`), take - 1));
    chunks.push({ start: cursor, end: chunkEnd });
    cursor = toDateString(addDays(new Date(`${chunkEnd}T00:00:00Z`), 1));
  }
  return chunks;
}

export function planCalendarSweep(watch: NormalizedWatch): CalendarPlan | null {
  // A long-weekend pool comes from the holiday calendar: a handful of specific
  // dates with lengths that vary per holiday. A window-wide calendar call
  // would return 68 points to find 9 wanted ones, per distinct length, which
  // buys almost nothing. Left on the direct path deliberately.
  if (watch.poolType === "priority") return null;

  // A regular weekend pool DOES reduce to fixed trip lengths: Friday->Sunday
  // is 2 days, and the nearby-city Saturday->Sunday variant is 1. One calendar
  // call per city covers every Friday in the window at once.
  //
  // Which date pairs actually belong is still decided by buildWeekendPool --
  // the runner screens the returned points by membership in the real pool
  // rather than re-deriving a weekday rule here, so the two can never drift.
  if (watch.poolType === "regular") {
    const chunks = chunkDepartureWindow(watch.departStart, watch.departEnd);
    const queries: CalendarQuery[] = [];
    for (const city of watch.cities) {
      for (const chunk of chunks) {
        queries.push({ currency: watch.currency, origin: watch.origin, destination: city.code, rangeStart: chunk.start, rangeEnd: chunk.end, tripLengthDays: WEEKEND_TRIP_DAYS });
        if (city.nearby) {
          queries.push({ currency: watch.currency, origin: watch.origin, destination: city.code, rangeStart: chunk.start, rangeEnd: chunk.end, tripLengthDays: SATURDAY_VARIANT_DAYS });
        }
      }
    }
    return queries.length > 0 ? { queries } : null;
  }

  // A trip must last at least a day. Overlapping windows push the arithmetic
  // negative, and buildSimplePool prices those return-before-departure pairs
  // for real money; expressing the trip as a length instead makes them
  // unrepresentable rather than merely filtered.
  // A one-way has no trip length, so there is nothing to iterate: the engine
  // prices every departure in the range in a single call. That makes it the
  // cheapest shape we can watch, which is the reverse of what the
  // round-trip-only planner implied.
  if (watch.tripType === "one_way") {
    const queries: CalendarQuery[] = [];
    for (const city of watch.cities) {
      for (const chunk of chunkDepartureWindow(watch.departStart, watch.departEnd)) {
        queries.push({
          origin: watch.origin,
          destination: city.code,
          rangeStart: chunk.start,
          rangeEnd: chunk.end,
          tripLengthDays: null,
        });
      }
    }
    return queries.length ? { queries } : null;
  }

  const windowMin = Math.max(1, daysBetween(watch.departEnd, watch.returnStart));
  const windowMax = daysBetween(watch.departStart, watch.returnEnd);

  // A stated trip length NARROWS the window-derived range; it never widens
  // it, because a length the windows cannot produce would buy a calendar call
  // that can only come back empty. "About a week in May" costs 5 calls this
  // way and 39 without, measured against the live planner.
  const minLength = Math.max(windowMin, watch.tripLengthMin ?? windowMin);
  const maxLength = Math.min(windowMax, watch.tripLengthMax ?? windowMax);

  const chunks = chunkDepartureWindow(watch.departStart, watch.departEnd);

  const queries: CalendarQuery[] = [];
  for (const city of watch.cities) {
    for (let length = minLength; length <= maxLength; length++) {
      for (const chunk of chunks) {
        queries.push({
          origin: watch.origin,
          destination: city.code,
          rangeStart: chunk.start,
          rangeEnd: chunk.end,
          tripLengthDays: length,
        });
      }
    }
  }

  // What the existing per-date-pair path would spend on a full sweep. The
  // calendar is only worth using when it buys the same ground for strictly
  // fewer calls -- for a single-date watch it ties, and a tie must go to the
  // direct path because the calendar returns no itinerary and no price_insights.
  const departDays = daysBetween(watch.departStart, watch.departEnd) + 1;
  const returnDays = daysBetween(watch.returnStart, watch.returnEnd) + 1;
  const directCallCount = watch.cities.length * departDays * returnDays;
  if (queries.length >= directCallCount) return null;

  return { queries };
}

// Turns one calendar response into the date pairs this watch actually asked
// for. A call at a fixed trip length covers every departure in the range, so
// its later points carry return dates past returnEnd -- real prices for trips
// the watch never requested. Scoring those would alert on a trip the traveller
// cannot take, so the return window is re-applied here rather than trusted
// from the request.
export function screenCalendarPoints(
  watch: NormalizedWatch,
  destination: string,
  points: CalendarPricePoint[],
  allowedComboKeys?: Set<string>
): ScreenedCombo[] {
  const screened: ScreenedCombo[] = [];
  for (const point of points) {
    if (!Number.isFinite(point.price)) continue;

    // A one-way point carries no return_date. A return watch must still
    // reject such a point -- otherwise a malformed response would be priced
    // as though it were a valid round trip.
    const oneWay = watch.tripType === "one_way";
    if (!oneWay && !point.returnDate) continue;
    // Narrowed once here rather than at each use: the guard above has already
    // dropped a return point with no return date.
    const returnDate = point.returnDate ?? null;

    if (oneWay) {
      if (point.outboundDate < watch.departStart || point.outboundDate > watch.departEnd) continue;
    } else if (!returnDate) {
      continue;
    } else if (allowedComboKeys) {
      // Weekend pools: the pool itself is the authority on which date pairs
      // belong, so membership replaces the window check rather than
      // supplementing it -- a Friday->Sunday pair can sit outside the return
      // window as written and still be exactly what the pool asked for.
      if (!allowedComboKeys.has(`${watch.origin}:${destination}:${point.outboundDate}:${returnDate}`)) continue;
    } else {
      if (point.outboundDate < watch.departStart || point.outboundDate > watch.departEnd) continue;
      if (returnDate < watch.returnStart || returnDate > watch.returnEnd) continue;
    }
    screened.push({
      combo: {
        watchId: watch.id,
        origin: watch.origin,
        destination,
        dateOut: point.outboundDate,
        // undefined, not null: a one-way combo has no return leg, and the
        // search layer keys off dateIn being absent to ask for type=2.
        dateIn: returnDate ?? undefined,
      },
      price: point.price,
      lowPrice: point.lowPrice,
    });
  }
  return screened;
}

export type SweepStrategy = { kind: "calendar"; plan: CalendarPlan } | { kind: "direct" };

// The single gate between the existing per-date-pair sweep and calendar
// screening. Everything that could change production behaviour funnels through
// here, so `enabled === false` is a hard guarantee that nothing changes --
// which is why it takes the flag as an argument rather than reading config
// itself, and why it is tested with the flag both ways on a watch that would
// otherwise qualify.
export function sweepStrategy(watch: NormalizedWatch, enabled: boolean): SweepStrategy {
  if (!enabled) return { kind: "direct" };
  const plan = planCalendarSweep(watch);
  return plan ? { kind: "calendar", plan } : { kind: "direct" };
}

// Which screened date pair, if any, is worth spending a real google_flights
// call on. This is the saving: a sweep that finds nothing promising costs one
// calendar call and stops, and only a plausible deal pays for itinerary data.
//
// Cap-or-better is the test, widened to the engine's own low_price flag only
// for watches that alert on a median drop -- those can deal above their cap,
// and low_price is the sole cheapness signal available before stage two. A
// cap-only watch must not gain a new reason to alert.
export function pickCalendarCandidate(watch: NormalizedWatch, screened: ScreenedCombo[]): ScreenedCombo | null {
  const worthPricing = screened.filter(
    (s) => s.price <= watch.maxPriceCad || (watch.medianThresholdPct !== null && s.lowPrice)
  );
  if (worthPricing.length === 0) return null;
  return worthPricing.reduce((a, b) => (a.price <= b.price ? a : b));
}

// What one full sweep of this watch actually costs in SerpApi calls, under
// whichever strategy it will use. The budget allocator needs the real figure:
// a calendar-screened watch costs its query count (16 for ruther_yyz), not its
// cartesian pool (72), and feeding the allocator the larger number would
// reserve capacity the watch cannot spend.
export function sweepCallCost(
  watch: NormalizedWatch,
  screeningEnabled: boolean,
  poolSizeFor: (w: NormalizedWatch) => number
): number {
  const strategy = sweepStrategy(watch, screeningEnabled);
  return strategy.kind === "calendar" ? strategy.plan.queries.length : poolSizeFor(watch);
}
