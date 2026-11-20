import type { Env } from "../env";
import { FRIEND_WATCHES, FRIEND_WATCH_CALLS_PER_TICK, ALERTS, JOB_PAUSED, type FriendWatch } from "../config";
import { addDays, toDateString } from "../lib/dates";
import { reserveSerpApiCall, searchWithRetry, type SerpApiReservation } from "../lib/quota";
import { consumeCursor } from "../lib/rotationCursor";
import { logPriceCheck, recordAlert } from "../lib/db";
import { renderAlertEmail, sendAlert } from "../lib/email";
import { searchSerpApiReturnLeg } from "../providers/serpapi";

export interface FriendCombo {
  watch: FriendWatch;
  dateOut: string;
  dateIn: string;
}

export function datesInRange(start: string, end: string): string[] {
  const dates: string[] = [];
  let d = new Date(`${start}T00:00:00Z`);
  const endDate = new Date(`${end}T00:00:00Z`);
  while (d <= endDate) {
    dates.push(toDateString(d));
    d = addDays(d, 1);
  }
  return dates;
}

// Every depart x return date-pair for every watch -- all valid here since each
// watch's departRange fully precedes its returnRange, so no trip-length filter
// is needed (unlike weekendRotation's Friday/Saturday rules).
export function buildFriendPool(watches: FriendWatch[]): FriendCombo[] {
  const pool: FriendCombo[] = [];
  for (const watch of watches) {
    for (const dateOut of datesInRange(watch.departRange.start, watch.departRange.end)) {
      for (const dateIn of datesInRange(watch.returnRange.start, watch.returnRange.end)) {
        pool.push({ watch, dateOut, dateIn });
      }
    }
  }
  return pool;
}

async function processCombo(env: Env, combo: FriendCombo, reservation: SerpApiReservation): Promise<void> {
  const { watch, dateOut, dateIn } = combo;
  const comboId = `friend_watch:${watch.id}:${dateOut}:${dateIn}`;

  const { offers } = await searchWithRetry(
    env,
    { origin: watch.origin, destination: watch.destination, dateOut, dateIn },
    reservation,
    comboId
  );
  if (!offers.length) return;

  const cheapest = offers.reduce((a, b) => (a.price < b.price ? a : b));
  await logPriceCheck(env, "friend_watch", watch.origin, watch.destination, dateOut, dateIn, cheapest, true);

  if (cheapest.price > watch.maxPriceCad) return;

  // The first call only ever returns outbound options (confirmed via SerpApi's
  // docs) -- resolve the actual return flight (real times, real total price)
  // with a second call, but only now that there's an actual deal to send.
  // Steady-state call usage on non-deal checks is unaffected.
  let finalOffer = cheapest;
  if (cheapest.departureToken) {
    const returnReservation = await reserveSerpApiCall(env);
    if (returnReservation) {
      const { offers: returnOffers } = await searchWithRetry(
        env,
        { origin: watch.origin, destination: watch.destination, dateOut, dateIn },
        returnReservation,
        `${comboId}:return`,
        (searchParams, apiKey) => searchSerpApiReturnLeg(searchParams, cheapest.departureToken!, apiKey)
      );
      if (returnOffers.length) {
        finalOffer = returnOffers.reduce((a, b) => (a.price < b.price ? a : b));
      }
    }
  }

  // Re-check against the fully resolved price -- it's authoritative, and can
  // occasionally land just over/under the first call's outbound-only estimate.
  if (finalOffer.price > watch.maxPriceCad) return;

  const dedupeKey = `${comboId}:${Math.round(finalOffer.price)}`;
  await recordAlert(env, dedupeKey, "friend_watch", watch.origin, watch.destination, dateOut, dateIn, finalOffer.price, finalOffer.source);

  const hasReturnLegData = finalOffer !== cheapest;
  const { subject, html } = renderAlertEmail({
    jobLabel: `${watch.origin} to ${watch.destination}`,
    origin: watch.origin,
    destination: watch.destination,
    dateOut,
    dateIn,
    price: finalOffer.price,
    isDeal: true,
    departureTime: cheapest.departureTime,
    arrivalTime: cheapest.arrivalTime,
    returnDepartureTime: hasReturnLegData ? finalOffer.departureTime : undefined,
    returnArrivalTime: hasReturnLegData ? finalOffer.arrivalTime : undefined,
  });
  // bcc so Ruther's alert also lands in your own inbox without cluttering his.
  await sendAlert(env, subject, html, watch.email, ALERTS.toEmail);
}

export async function runFriendWatchTick(env: Env): Promise<void> {
  if (JOB_PAUSED.friendWatch) return;
  const pool = buildFriendPool(FRIEND_WATCHES);
  if (pool.length === 0) return;

  for (let i = 0; i < FRIEND_WATCH_CALLS_PER_TICK; i++) {
    const reservation = await reserveSerpApiCall(env);
    if (!reservation) return; // every account's daily budget is exhausted

    const index = await consumeCursor(env, "friend_watch", pool.length);
    await processCombo(env, pool[index], reservation);
  }
}
