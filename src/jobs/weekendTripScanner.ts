import type { Env } from "../env";
import { WEEKEND_TRIP_SCAN } from "../config";
import { searchSerpApi } from "../providers/serpapi";
import { searchIgnav } from "../providers/ignav";
import { logPriceCheck, getRollingMedian, alreadyAlerted, recordAlert } from "../lib/db";
import { sendAlert } from "../lib/email";
import { addDays, toDateString } from "../lib/dates";
import type { FlightOffer } from "../types";

interface Weekend {
  friday: string;
  saturday: string;
  sunday: string;
}

function upcomingWeekends(from: Date, count: number): Weekend[] {
  const weekends: Weekend[] = [];
  let d = new Date(from);
  // getUTCDay: 0=Sun..6=Sat. Advance to the next Friday (5) that's still ahead of `from`.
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

function hourOf(dateTimeStr: string | undefined): number | null {
  // SerpApi returns local times like "2026-11-22 06:20" -- no timezone library needed,
  // just the hour digits.
  const match = dateTimeStr?.match(/\d{4}-\d{2}-\d{2}\s+(\d{2}):/);
  return match ? Number(match[1]) : null;
}

function dateOf(dateTimeStr: string | undefined): string | null {
  return dateTimeStr?.slice(0, 10) ?? null;
}

// The core "no Friday hotel night" rule: either the outbound departs Friday and the
// arrival lands on the Saturday of this weekend (red-eye / long-layover multi-stop --
// works for far destinations because of time-zone gain), or it departs Saturday itself
// before the configured cutoff hour (the nearby-destination fallback, since a same-day
// short-haul flight lands the same evening regardless of when it leaves).
function satisfiesArrivalRule(offer: FlightOffer, weekend: Weekend, queriedDateOut: string): boolean {
  if (queriedDateOut === weekend.saturday) {
    const hour = hourOf(offer.departureTime);
    return hour !== null && hour <= WEEKEND_TRIP_SCAN.saturdayDepartureCutoffHour;
  }
  return dateOf(offer.arrivalTime) === weekend.saturday;
}

async function searchBothProviders(
  env: Env,
  origin: string,
  destination: string,
  dateOut: string,
  dateIn: string
): Promise<FlightOffer[]> {
  const results = await Promise.allSettled([
    searchSerpApi({ origin, destination, dateOut, dateIn }, env),
    searchIgnav({ origin, destination, dateOut, dateIn }, env),
  ]);
  return results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
}

export async function runWeekendTripScan(env: Env): Promise<void> {
  const weekends = upcomingWeekends(new Date(), WEEKEND_TRIP_SCAN.weekendsAhead);

  for (const weekend of weekends) {
    for (const dest of WEEKEND_TRIP_SCAN.destinations) {
      const searchDates = dest.nearby ? [weekend.friday, weekend.saturday] : [weekend.friday];

      const qualifying: FlightOffer[] = [];
      for (const dateOut of searchDates) {
        const offers = await searchBothProviders(env, WEEKEND_TRIP_SCAN.origin, dest.code, dateOut, weekend.sunday).catch(
          (err) => {
            console.error(`weekend trip search failed for ${dest.code} on ${dateOut}`, err);
            return [] as FlightOffer[];
          }
        );

        for (const offer of offers) {
          const matchesRule = satisfiesArrivalRule(offer, weekend, dateOut);
          await logPriceCheck(env, "weekend_trip", WEEKEND_TRIP_SCAN.origin, dest.code, dateOut, weekend.sunday, offer, matchesRule);
          if (matchesRule) qualifying.push(offer);
        }
      }

      if (!qualifying.length) continue;
      const cheapest = qualifying.reduce((a, b) => (a.price < b.price ? a : b));

      const median = await getRollingMedian(env, WEEKEND_TRIP_SCAN.origin, dest.code);
      const underBudget = cheapest.price <= WEEKEND_TRIP_SCAN.budgetCapCad;
      const bigDrop = median !== null && cheapest.price <= median * (1 - WEEKEND_TRIP_SCAN.dealThresholdPct);
      if (!underBudget && !bigDrop) continue;

      const dedupeKey = `weekend_trip:${dest.code}:${weekend.saturday}:${Math.round(cheapest.price)}`;
      if (await alreadyAlerted(env, dedupeKey)) continue;

      const reasons = [underBudget ? `under your $${WEEKEND_TRIP_SCAN.budgetCapCad} cap` : null, bigDrop ? "well below this route's usual price" : null]
        .filter(Boolean)
        .join(" and ");
      const newCityTag = dest.visited ? "" : " (new city!)";

      await sendAlert(
        env,
        `Weekend trip: YVR to ${dest.city}${newCityTag} for $${cheapest.price} ${cheapest.currency}`,
        `<p>${reasons}, and lands Saturday without a Friday hotel night.</p>
         <ul>
           <li>Depart: ${cheapest.departureTime ?? "(time not available from " + cheapest.source + ")"}</li>
           <li>Arrive: ${cheapest.arrivalTime ?? "(time not available from " + cheapest.source + ")"}</li>
           <li>Return: ${weekend.sunday}</li>
           <li>Stops: ${cheapest.stops ?? "unknown"}</li>
           <li>Price: $${cheapest.price} ${cheapest.currency} (source: ${cheapest.source})</li>
           ${median !== null ? `<li>This route's rolling median: $${Math.round(median)}</li>` : ""}
         </ul>`
      );
      await recordAlert(
        env,
        dedupeKey,
        "weekend_trip",
        WEEKEND_TRIP_SCAN.origin,
        dest.code,
        weekend.friday,
        weekend.sunday,
        cheapest.price,
        cheapest.source
      );
    }
  }
}
