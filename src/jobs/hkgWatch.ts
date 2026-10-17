import type { Env } from "../env";
import { HKG_WATCH, ALERTS, JOB_PAUSED } from "../config";
import { reserveSerpApiCall } from "../lib/quota";
import { consumeCursor } from "../lib/rotationCursor";
import { searchSerpApi } from "../providers/serpapi";
import { logPriceCheck, recordAlert } from "../lib/db";
import { renderAlertEmail, sendAlert } from "../lib/email";
import { addDays, toDateString } from "../lib/dates";

export function hkgWindowLengthDays(today: string, lastOutboundDate: string): number {
  const diffDays = Math.round((new Date(lastOutboundDate).getTime() - new Date(today).getTime()) / 86400000);
  return diffDays + 1;
}

export function computeHkgCandidateDate(
  anchorDate: string,
  position: number,
  windowLengthDays: number,
  tripLengthDays: number
): { dateOut: string; dateIn: string } {
  const idx = position % windowLengthDays;
  const dateOut = toDateString(addDays(new Date(anchorDate), idx));
  const dateIn = toDateString(addDays(new Date(dateOut), tripLengthDays));
  return { dateOut, dateIn };
}

export async function runHkgWatchTick(env: Env): Promise<void> {
  if (JOB_PAUSED.hkgWatch) return;
  const today = toDateString(new Date());
  const windowLengthDays = hkgWindowLengthDays(today, HKG_WATCH.lastOutboundDate);
  if (windowLengthDays <= 0) return; // season's search window has closed

  const apiKey = await reserveSerpApiCall(env);
  if (!apiKey) return;

  const position = await consumeCursor(env, "hkg_watch", windowLengthDays);
  const { dateOut, dateIn } = computeHkgCandidateDate(today, position, windowLengthDays, HKG_WATCH.tripLengthDays);

  const offers = await searchSerpApi(
    { origin: HKG_WATCH.origin, destination: HKG_WATCH.destination, dateOut, dateIn },
    apiKey
  ).catch((err) => {
    console.error(`hkg_watch search failed for ${dateOut}-${dateIn}`, err);
    return [];
  });

  if (!offers.length) {
    const { subject, html } = renderAlertEmail({
      jobLabel: "YVR to Hong Kong",
      origin: HKG_WATCH.origin,
      destination: HKG_WATCH.destination,
      dateOut,
      dateIn,
      source: "serpapi",
      isDeal: false,
      note: `No flights found for ${dateOut} to ${dateIn}.`,
    });
    await sendAlert(env, subject, html);
    return;
  }

  const cheapest = offers.reduce((a, b) => (a.price < b.price ? a : b));
  const isDeal = cheapest.price <= ALERTS.maxAlertPriceCad;

  await logPriceCheck(env, "hkg_watch", HKG_WATCH.origin, HKG_WATCH.destination, dateOut, dateIn, cheapest, isDeal);

  if (isDeal) {
    const dedupeKey = `hkg_watch:${dateOut}:${dateIn}:${Math.round(cheapest.price)}`;
    await recordAlert(
      env,
      dedupeKey,
      "hkg_watch",
      HKG_WATCH.origin,
      HKG_WATCH.destination,
      dateOut,
      dateIn,
      cheapest.price,
      cheapest.source
    );
  }

  const { subject, html } = renderAlertEmail({
    jobLabel: "YVR to Hong Kong",
    origin: HKG_WATCH.origin,
    destination: HKG_WATCH.destination,
    dateOut,
    dateIn,
    price: cheapest.price,
    source: cheapest.source,
    isDeal,
    rawOffer: cheapest.raw,
  });
  await sendAlert(env, subject, html);
}
