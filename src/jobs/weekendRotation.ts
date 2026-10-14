import type { Env } from "../env";
import { LONG_WEEKEND_SCAN, WEEKEND_TRIP_SCAN, ALERTS } from "../config";
import { computeUpcomingLongWeekends } from "../lib/holidays";
import { addDays, toDateString } from "../lib/dates";
import { tryReserveCall } from "../lib/quota";
import { consumeCursor } from "../lib/rotationCursor";
import { searchSerpApi } from "../providers/serpapi";
import { logPriceCheck, getRollingMedian, recordAlert } from "../lib/db";
import { renderAlertEmail, sendAlert } from "../lib/email";
import type { FlightOffer } from "../types";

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

function upcomingWeekends(from: Date, count: number): Weekend[] {
  const weekends: Weekend[] = [];
  let d = new Date(from);
  while (d.getUTCDay() !== 5) d = addDays(d, 1);
  for (let i = 0; i < count; i++) {
    const friday = addDays(d, i * 7);
    weekends.push({
      friday: toDateString(friday),
      saturday: toDateString(addDays(friday, 1)),
      sunday: toDateString(addDays(friday, 2)),
    });
  }
  return weekends;
}

export function buildRotationPool(fromDate: Date): RotationCombo[] {
  const pool: RotationCombo[] = [];

  const nextLongWeekend = computeUpcomingLongWeekends(fromDate, LONG_WEEKEND_SCAN.monthsAhead).slice(
    0,
    LONG_WEEKEND_SCAN.trackNextN
  )[0];
  if (nextLongWeekend) {
    for (const dest of LONG_WEEKEND_SCAN.destinations) {
      pool.push({
        comboId: `long_weekend:${dest}`,
        jobType: "long_weekend",
        origin: LONG_WEEKEND_SCAN.origin,
        destination: dest,
        dateOut: nextLongWeekend.departDate,
        dateIn: nextLongWeekend.returnDate,
      });
    }
  }

  const weekends = upcomingWeekends(fromDate, WEEKEND_TRIP_SCAN.weekendsAhead);
  for (const weekend of weekends) {
    for (const dest of WEEKEND_TRIP_SCAN.destinations) {
      if (dest.nearby) {
        pool.push({
          comboId: `weekend_trip:${dest.code}:fri`,
          jobType: "weekend_trip",
          origin: WEEKEND_TRIP_SCAN.origin,
          destination: dest.code,
          dateOut: weekend.friday,
          dateIn: weekend.sunday,
        });
        pool.push({
          comboId: `weekend_trip:${dest.code}:sat`,
          jobType: "weekend_trip",
          origin: WEEKEND_TRIP_SCAN.origin,
          destination: dest.code,
          dateOut: weekend.saturday,
          dateIn: weekend.sunday,
          saturdayDepartureVariant: true,
        });
      } else {
        pool.push({
          comboId: `weekend_trip:${dest.code}`,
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

export async function runWeekendRotationTick(env: Env): Promise<void> {
  if (!(await tryReserveCall(env))) return;

  const pool = buildRotationPool(new Date());
  if (pool.length === 0) return; // nothing to search this tick

  const index = await consumeCursor(env, "weekend_rotation", pool.length);
  const combo = pool[index];

  const offers = await searchSerpApi(
    { origin: combo.origin, destination: combo.destination, dateOut: combo.dateOut, dateIn: combo.dateIn },
    env
  ).catch((err) => {
    console.error(`${combo.comboId} search failed for ${combo.dateOut}-${combo.dateIn}`, err);
    return [];
  });

  if (!offers.length) {
    await sendRecap(env, combo, `No flights found for ${combo.dateOut} to ${combo.dateIn}.`);
    return;
  }

  if (combo.jobType === "weekend_trip") {
    const classified = classifyOffersForLogging(combo, offers);
    for (const { offer, matched } of classified) {
      await logPriceCheck(env, combo.jobType, combo.origin, combo.destination, combo.dateOut, combo.dateIn, offer, matched);
    }
    const candidates = classified.filter((c) => c.matched).map((c) => c.offer);
    if (!candidates.length) {
      await sendRecap(env, combo, `No qualifying flights found for ${combo.destination} this weekend.`);
      return;
    }
    await finishTick(env, combo, candidates);
    return;
  }

  // long_weekend: no arrival-rule filtering, log only the cheapest (matches original longWeekendScanner behavior).
  await finishTick(env, combo, offers);
}

async function finishTick(env: Env, combo: RotationCombo, candidates: FlightOffer[]): Promise<void> {
  const cheapest = candidates.reduce((a, b) => (a.price < b.price ? a : b));
  if (combo.jobType === "long_weekend") {
    await logPriceCheck(env, combo.jobType, combo.origin, combo.destination, combo.dateOut, combo.dateIn, cheapest, true);
  }

  const median = await getRollingMedian(env, combo.origin, combo.destination);
  const dropPct = median ? (median - cheapest.price) / median : 0;
  const meetsOwnThreshold =
    combo.jobType === "long_weekend"
      ? median !== null && dropPct >= LONG_WEEKEND_SCAN.dealThresholdPct
      : cheapest.price <= WEEKEND_TRIP_SCAN.budgetCapCad || (median !== null && dropPct >= WEEKEND_TRIP_SCAN.dealThresholdPct);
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
