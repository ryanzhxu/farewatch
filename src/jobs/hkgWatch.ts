import type { Env } from "../env";
import { HKG_WATCH, ALERTS } from "../config";
import { tryReserveCall } from "../lib/quota";
import { consumeCursor } from "../lib/rotationCursor";
import { searchSerpApi } from "../providers/serpapi";
import { logPriceCheck, alreadyAlerted, recordAlert } from "../lib/db";
import { renderAlertEmail, sendAlert } from "../lib/email";
import { addDays, toDateString } from "../lib/dates";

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
  if (!(await tryReserveCall(env))) return;

  const position = await consumeCursor(env, "hkg_watch", HKG_WATCH.windowLengthDays);
  const { dateOut, dateIn } = computeHkgCandidateDate(
    HKG_WATCH.anchorDate,
    position,
    HKG_WATCH.windowLengthDays,
    HKG_WATCH.tripLengthDays
  );

  const offers = await searchSerpApi(
    { origin: HKG_WATCH.origin, destination: HKG_WATCH.destination, dateOut, dateIn },
    env
  ).catch(() => []);

  if (!offers.length) {
    const { subject, html } = renderAlertEmail({
      jobLabel: "YVR to Hong Kong",
      origin: HKG_WATCH.origin,
      destination: HKG_WATCH.destination,
      dateOut,
      dateIn,
      price: 0,
      source: "serpapi",
      isDeal: false,
    });
    await sendAlert(env, subject, html);
    return;
  }

  const cheapest = offers.reduce((a, b) => (a.price < b.price ? a : b));
  const isDeal = cheapest.price <= ALERTS.maxAlertPriceCad;

  await logPriceCheck(env, "hkg_watch", HKG_WATCH.origin, HKG_WATCH.destination, dateOut, dateIn, cheapest, isDeal);

  if (isDeal) {
    const dedupeKey = `hkg_watch:${dateOut}:${dateIn}:${Math.round(cheapest.price)}`;
    if (await alreadyAlerted(env, dedupeKey)) return;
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
  });
  await sendAlert(env, subject, html);
}
