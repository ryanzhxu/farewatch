import type { Env } from "../env";
import { LONG_WEEKEND_SCAN, WEEKEND_TRIP_SCAN, SEARCH_WINDOW_END, ALERTS, CALLS_PER_TICK } from "../config";
import { computeUpcomingLongWeekends } from "../lib/holidays";
import { addDays, toDateString } from "../lib/dates";
import { reserveSerpApiCall, searchWithRetry, type SerpApiReservation } from "../lib/quota";
import { consumeCursor } from "../lib/rotationCursor";
import {
  logPriceCheck,
  getRollingMedian,
  recordAlert,
  getPriorityProgressToday,
  incrementPriorityProgressToday,
} from "../lib/db";
import { renderAlertEmail, sendAlert } from "../lib/email";
import type { FlightOffer, PriceInsights } from "../types";

export interface RotationCombo {
  comboId: string;
  jobType: "long_weekend" | "weekend_trip";
  origin: string;
  destination: string;
  dateOut: string;
  dateIn: string;
  saturdayDepartureVariant?: boolean;
}

interface Weekend {
  friday: string;
  saturday: string;
  sunday: string;
}

function fridaysInWindow(from: Date, windowEnd: string): Weekend[] {
  const weekends: Weekend[] = [];
  let d = new Date(from);
  while (d.getUTCDay() !== 5) d = addDays(d, 1);
  const end = new Date(`${windowEnd}T00:00:00Z`);
  while (d <= end) {
    weekends.push({
      friday: toDateString(d),
      saturday: toDateString(addDays(d, 1)),
      sunday: toDateString(addDays(d, 2)),
    });
    d = addDays(d, 7);
  }
  return weekends;
}

// Every upcoming long weekend (Christmas, New Year's, etc.) within the search
// window, x every long-weekend destination. "Most preferred" per the user --
// no rotation needed here, the whole pool is meant to be checked every day.
export function buildPriorityPool(fromDate: Date): RotationCombo[] {
  const pool: RotationCombo[] = [];
  const longWeekends = computeUpcomingLongWeekends(fromDate, LONG_WEEKEND_SCAN.monthsAhead).filter(
    (lw) => lw.departDate <= SEARCH_WINDOW_END && !LONG_WEEKEND_SCAN.excludedDepartDates.includes(lw.departDate)
  );
  for (const lw of longWeekends) {
    for (const dest of LONG_WEEKEND_SCAN.destinations) {
      pool.push({
        comboId: `long_weekend:${dest}:${lw.departDate}`,
        jobType: "long_weekend",
        origin: LONG_WEEKEND_SCAN.origin,
        destination: dest,
        dateOut: lw.departDate,
        dateIn: lw.returnDate,
      });
    }
  }
  return pool;
}

// Every ordinary (non-holiday) weekend within the search window, x every
// weekend-trip destination. "Also acceptable" -- lower priority, still rotated
// through via a persisted cursor since the pool is too big to check all at once.
export function buildRegularPool(fromDate: Date): RotationCombo[] {
  const pool: RotationCombo[] = [];
  const priorityRanges = computeUpcomingLongWeekends(fromDate, LONG_WEEKEND_SCAN.monthsAhead)
    .filter((lw) => lw.departDate <= SEARCH_WINDOW_END)
    .map((lw) => ({ start: lw.departDate, end: lw.returnDate }));

  const weekends = fridaysInWindow(fromDate, SEARCH_WINDOW_END).filter(
    (w) =>
      !priorityRanges.some((r) => r.start <= w.friday && w.friday <= r.end) &&
      !WEEKEND_TRIP_SCAN.excludedFridays.includes(w.friday)
  );
  for (const weekend of weekends) {
    for (const dest of WEEKEND_TRIP_SCAN.destinations) {
      if (dest.nearby) {
        pool.push({
          comboId: `weekend_trip:${dest.code}:fri:${weekend.friday}`,
          jobType: "weekend_trip",
          origin: WEEKEND_TRIP_SCAN.origin,
          destination: dest.code,
          dateOut: weekend.friday,
          dateIn: weekend.sunday,
        });
        pool.push({
          comboId: `weekend_trip:${dest.code}:sat:${weekend.friday}`,
          jobType: "weekend_trip",
          origin: WEEKEND_TRIP_SCAN.origin,
          destination: dest.code,
          dateOut: weekend.saturday,
          dateIn: weekend.sunday,
          saturdayDepartureVariant: true,
        });
      } else {
        pool.push({
          comboId: `weekend_trip:${dest.code}:${weekend.friday}`,
          jobType: "weekend_trip",
          origin: WEEKEND_TRIP_SCAN.origin,
          destination: dest.code,
          dateOut: weekend.friday,
          dateIn: weekend.sunday,
        });
      }
    }
  }
  return pool;
}

export function isPriorityTurn(priorityDoneToday: number, priorityPoolSize: number): boolean {
  return priorityDoneToday < priorityPoolSize;
}

function hourOf(dateTimeStr: string | undefined): number | null {
  const match = dateTimeStr?.match(/\d{4}-\d{2}-\d{2}\s+(\d{2}):/);
  return match ? Number(match[1]) : null;
}

function dateOf(dateTimeStr: string | undefined): string | null {
  return dateTimeStr?.slice(0, 10) ?? null;
}

function satisfiesSaturdayCutoff(offer: FlightOffer, cutoffHour: number): boolean {
  const hour = hourOf(offer.departureTime);
  return hour !== null && hour <= cutoffHour;
}

function arrivesOnSaturday(offer: FlightOffer, saturdayDate: string): boolean {
  return dateOf(offer.arrivalTime) === saturdayDate;
}

export function classifyOffersForLogging(
  combo: RotationCombo,
  offers: FlightOffer[]
): { offer: FlightOffer; matched: boolean }[] {
  if (combo.jobType === "long_weekend") {
    return offers.map((offer) => ({ offer, matched: true }));
  }
  if (combo.saturdayDepartureVariant) {
    return offers.map((offer) => ({
      offer,
      matched: satisfiesSaturdayCutoff(offer, WEEKEND_TRIP_SCAN.saturdayDepartureCutoffHour),
    }));
  }
  const saturdayDate = toDateString(addDays(new Date(combo.dateOut), 1));
  return offers.map((offer) => ({ offer, matched: arrivesOnSaturday(offer, saturdayDate) }));
}

async function sendRecap(env: Env, combo: RotationCombo, note: string): Promise<void> {
  const { subject, html } = renderAlertEmail({
    jobLabel: `YVR to ${combo.destination}`,
    origin: combo.origin,
    destination: combo.destination,
    dateOut: combo.dateOut,
    dateIn: combo.dateIn,
    source: "serpapi",
    isDeal: false,
    note,
  });
  await sendAlert(env, subject, html);
}

async function processCombo(env: Env, combo: RotationCombo, reservation: SerpApiReservation): Promise<void> {
  const { offers, priceInsights } = await searchWithRetry(
    env,
    { origin: combo.origin, destination: combo.destination, dateOut: combo.dateOut, dateIn: combo.dateIn },
    reservation,
    combo.comboId
  );

  if (!offers.length) {
    await sendRecap(env, combo, `No flights found for ${combo.dateOut} to ${combo.dateIn}.`);
    return;
  }

  if (combo.jobType === "weekend_trip") {
    const classified = classifyOffersForLogging(combo, offers);
    for (const { offer, matched } of classified) {
      await logPriceCheck(env, combo.jobType, combo.origin, combo.destination, combo.dateOut, combo.dateIn, offer, matched, priceInsights);
    }
    const candidates = classified.filter((c) => c.matched).map((c) => c.offer);
    if (!candidates.length) {
      await sendRecap(env, combo, `No qualifying flights found for ${combo.destination} this weekend.`);
      return;
    }
    await finishTick(env, combo, candidates, priceInsights);
    return;
  }

  // long_weekend: no arrival-rule filtering, log only the cheapest (matches original longWeekendScanner behavior).
  await finishTick(env, combo, offers, priceInsights);
}

async function finishTick(
  env: Env,
  combo: RotationCombo,
  candidates: FlightOffer[],
  priceInsights?: PriceInsights
): Promise<void> {
  const cheapest = candidates.reduce((a, b) => (a.price < b.price ? a : b));
  if (combo.jobType === "long_weekend") {
    await logPriceCheck(env, combo.jobType, combo.origin, combo.destination, combo.dateOut, combo.dateIn, cheapest, true, priceInsights);
  }

  const median = await getRollingMedian(env, combo.origin, combo.destination);
  const dropPct = median ? (median - cheapest.price) / median : 0;
  // Google's own low/typical/high verdict qualifies a deal on its own, so new
  // destinations don't have to wait weeks for our rolling median to mean anything.
  const googleFlagsLow = priceInsights?.priceLevel === "low";
  const meetsOwnThreshold =
    combo.jobType === "long_weekend"
      ? (median !== null && dropPct >= LONG_WEEKEND_SCAN.dealThresholdPct) || googleFlagsLow
      : cheapest.price <= WEEKEND_TRIP_SCAN.budgetCapCad ||
        (median !== null && dropPct >= WEEKEND_TRIP_SCAN.dealThresholdPct) ||
        googleFlagsLow;
  const isDeal = meetsOwnThreshold && cheapest.price <= ALERTS.maxAlertPriceCad;

  if (isDeal) {
    const dedupeKey = `${combo.comboId}:${combo.dateOut}:${Math.round(cheapest.price)}`;
    await recordAlert(
      env,
      dedupeKey,
      combo.jobType,
      combo.origin,
      combo.destination,
      combo.dateOut,
      combo.dateIn,
      cheapest.price,
      cheapest.source
    );
  }

  if (!isDeal) return;

  const { subject, html } = renderAlertEmail({
    jobLabel: `YVR to ${combo.destination}`,
    origin: combo.origin,
    destination: combo.destination,
    dateOut: combo.dateOut,
    dateIn: combo.dateIn,
    price: cheapest.price,
    source: cheapest.source,
    isDeal,
    dealPct: median !== null ? Math.round(dropPct * 100) : undefined,
    medianPrice: median ?? undefined,
  });
  await sendAlert(env, subject, html);
}

// Returns false only when every account is out of budget/quota for today --
// the signal for the tick loop to stop early. Reservation happens before any
// pool/cursor state is touched, so a dead day never advances the priority
// progress counter or rotation cursor for nothing.
async function runOneUnit(env: Env): Promise<boolean> {
  const reservation = await reserveSerpApiCall(env);
  if (!reservation) return false;

  const now = new Date();
  const priorityPool = buildPriorityPool(now);
  const priorityDoneToday = await getPriorityProgressToday(env);

  if (isPriorityTurn(priorityDoneToday, priorityPool.length)) {
    await incrementPriorityProgressToday(env);
    await processCombo(env, priorityPool[priorityDoneToday], reservation);
    return true;
  }

  const regularPool = buildRegularPool(now);
  if (regularPool.length === 0) return true;
  const index = await consumeCursor(env, "weekend_rotation", regularPool.length);
  await processCombo(env, regularPool[index], reservation);
  return true;
}

export async function runWeekendRotationTick(env: Env): Promise<void> {
  for (let i = 0; i < CALLS_PER_TICK; i++) {
    const attempted = await runOneUnit(env);
    if (!attempted) return; // every account's daily budget is exhausted
  }
}
