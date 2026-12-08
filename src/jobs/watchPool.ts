import { addDays, toDateString } from "../lib/dates";
import { computeUpcomingLongWeekends } from "../lib/holidays";

export interface NormalizedWatch {
  id: string;
  origin: string;
  cities: { code: string; nearby: boolean }[];
  departStart: string;
  departEnd: string;
  returnStart: string;
  returnEnd: string;
  maxPriceCad: number;
  /** What SerpApi is asked to quote in, and which median history applies. */
  currency: string;
  requireSaturdayArrival: boolean;
  medianThresholdPct: number | null;
  poolType: "priority" | "regular" | null;
  // Trip length in nights, when the watcher stated one. NULL on both means
  // "any length the date windows allow", which is how every watch behaved
  // before these existed.
  tripLengthMin: number | null;
  tripLengthMax: number | null;
  /** 'one_way' has no return leg at all; the return window is ignored. */
  tripType: "return" | "one_way";
  // When true, every search this watch performs gets reported to the owner
  // (never to recipientEmail/bccEmail) even when it's not a deal.
  reportEverySearch: boolean;
}

export interface WatchCombo {
  watchId: string;
  origin: string;
  destination: string;
  dateOut: string;
  /** Absent on a one-way: the search layer asks for type=2 when this is unset. */
  dateIn?: string;
  saturdayDepartureVariant?: boolean;
}

function datesInRange(start: string, end: string): string[] {
  const dates: string[] = [];
  let d = new Date(`${start}T00:00:00Z`);
  const endDate = new Date(`${end}T00:00:00Z`);
  while (d <= endDate) {
    dates.push(toDateString(d));
    d = addDays(d, 1);
  }
  return dates;
}

// How many combos buildSimplePool WOULD produce, computed rather than built.
// The budget allocator needs this number every tick for every active watch,
// and materialising the array just to read .length is pure waste: a watch with
// 3 cities and 30-day windows allocates 2,700 objects, 7 times a day, to
// learn a figure that is one multiplication. Kept beside buildSimplePool so
// the two stay in step -- the test asserts they agree.
export function simplePoolSize(watch: NormalizedWatch): number {
  const span = (start: string, end: string) => {
    const days = Math.floor((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
    return Number.isFinite(days) && days > 0 ? days : 0;
  };
  return watch.cities.length * span(watch.departStart, watch.departEnd) * span(watch.returnStart, watch.returnEnd);
}

export function buildSimplePool(watch: NormalizedWatch): WatchCombo[] {
  const pool: WatchCombo[] = [];
  for (const city of watch.cities) {
    for (const dateOut of datesInRange(watch.departStart, watch.departEnd)) {
      for (const dateIn of datesInRange(watch.returnStart, watch.returnEnd)) {
        pool.push({ watchId: watch.id, origin: watch.origin, destination: city.code, dateOut, dateIn });
      }
    }
  }
  return pool;
}

interface Weekend {
  friday: string;
  saturday: string;
  sunday: string;
}

function fridaysInWindow(start: string, end: string): Weekend[] {
  const weekends: Weekend[] = [];
  let d = new Date(`${start}T00:00:00Z`);
  // An invalid date's getUTCDay() is NaN, which is never === 5 -- without this
  // guard the alignment loop below never terminates (a malformed departStart
  // reaching here, bypassing the form's date-typed input, would hang the tick).
  if (Number.isNaN(d.getTime())) return [];
  while (d.getUTCDay() !== 5) d = addDays(d, 1);
  const endDate = new Date(`${end}T00:00:00Z`);
  while (d <= endDate) {
    weekends.push({ friday: toDateString(d), saturday: toDateString(addDays(d, 1)), sunday: toDateString(addDays(d, 2)) });
    d = addDays(d, 7);
  }
  return weekends;
}

// computeUpcomingLongWeekends only enumerates the first and last calendar year
// in its [now, now+monthsAhead] range (src/lib/holidays.ts), so anything over
// 12 silently skips whole years in between. 12 is the proven-safe value the
// deleted LONG_WEEKEND_SCAN used.
const LONG_WEEKEND_LOOKAHEAD_MONTHS = 12;

function pushCityVariants(pool: WatchCombo[], watch: NormalizedWatch, dateOut: string, dateIn: string, city: { code: string; nearby: boolean }, saturdayDateOut?: string): void {
  pool.push({ watchId: watch.id, origin: watch.origin, destination: city.code, dateOut, dateIn });
  if (city.nearby && saturdayDateOut) {
    pool.push({ watchId: watch.id, origin: watch.origin, destination: city.code, dateOut: saturdayDateOut, dateIn, saturdayDepartureVariant: true });
  }
}

export function buildWeekendPool(watch: NormalizedWatch, now: Date): WatchCombo[] {
  const pool: WatchCombo[] = [];

  if (watch.poolType === "priority") {
    const longWeekends = computeUpcomingLongWeekends(now, LONG_WEEKEND_LOOKAHEAD_MONTHS).filter(
      (lw) => lw.departDate >= watch.departStart && lw.departDate <= watch.departEnd
    );
    for (const lw of longWeekends) {
      for (const city of watch.cities) {
        pushCityVariants(pool, watch, lw.departDate, lw.returnDate, city);
      }
    }
    return pool;
  }

  const weekends = fridaysInWindow(watch.departStart, watch.departEnd);
  for (const weekend of weekends) {
    for (const city of watch.cities) {
      pushCityVariants(pool, watch, weekend.friday, weekend.sunday, city, weekend.saturday);
    }
  }
  return pool;
}

// Identity of one SerpApi search. Two watches asking for the same route on the
// same dates produce the same key, which is what lets a single paid call be
// scored for both of them within a tick (see runWatchesTick).
export function comboKey(c: Pick<WatchCombo, "origin" | "destination" | "dateOut" | "dateIn">): string {
  return `${c.origin}:${c.destination}:${c.dateOut}:${c.dateIn}`;
}

// Of the searches already paid for this tick, the ones that also sit in this
// watch's pool and weren't bought by this watch itself -- each can be scored
// for it at no extra API cost, off a response fetched seconds ago.
export function shareableCombos(pool: WatchCombo[], searchedKeys: Set<string>, ownKeys: Set<string>): WatchCombo[] {
  return pool.filter((c) => {
    const key = comboKey(c);
    return searchedKeys.has(key) && !ownKeys.has(key);
  });
}

// Simple watches (poolType null) never had Google's "low" auto-deal signal and
// must not gain it -- only advanced (pool-type) watches get it.
export function appliesGoogleLowSignal(poolType: NormalizedWatch["poolType"], priceLevel: string | undefined): boolean {
  return poolType !== null && priceLevel === "low";
}

export function isDealHit(
  price: number,
  watch: Pick<NormalizedWatch, "maxPriceCad" | "medianThresholdPct">,
  median: number | null,
  googleFlagsLow: boolean
): boolean {
  if (price <= watch.maxPriceCad) return true;
  if (watch.medianThresholdPct !== null && median !== null) {
    const dropPct = (median - price) / median;
    if (dropPct >= watch.medianThresholdPct) return true;
  }
  return googleFlagsLow;
}
