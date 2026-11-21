import type { Env } from "../env";
import { ALERTS, CALLS_PER_TICK } from "../config";
import { buildSimplePool, buildWeekendPool, isDealHit, appliesGoogleLowSignal, type WatchCombo } from "./watchPool";
import { allocateCallsPerTick, type WeightedWatch } from "../lib/watchBudget";
import { reserveSerpApiCall, searchWithRetry } from "../lib/quota";
import { searchSerpApiReturnLeg } from "../providers/serpapi";
import { logPriceCheck, recordAlert, getRollingMedian } from "../lib/db";
import { consumeCursor } from "../lib/rotationCursor";
import { renderAlertEmail, sendAlert } from "../lib/email";
import {
  listActiveWatches,
  getWatch,
  getWatchPriorityProgressToday,
  incrementWatchPriorityProgressToday,
  type Watch,
} from "../lib/watches";

// Always goes to the owner (ALERTS.toEmail), never watch.recipientEmail/bccEmail --
// a friend watching their own trip should never see "checked, no deal" noise,
// only the owner who opted a watch into reportEverySearch sees it.
async function sendSearchReport(
  env: Env,
  watch: Pick<Watch, "name">,
  combo: WatchCombo,
  result: { isDeal: false; note?: string; price?: number }
): Promise<void> {
  const { subject, html } = renderAlertEmail({
    jobLabel: `${watch.name} (${combo.origin} to ${combo.destination})`,
    origin: combo.origin,
    destination: combo.destination,
    dateOut: combo.dateOut,
    dateIn: combo.dateIn,
    isDeal: false,
    note: result.note,
    price: result.price,
  });
  await sendAlert(env, subject, html, ALERTS.toEmail);
}

export async function runWatchOnce(env: Env, watchId: string): Promise<void> {
  const watch = await getWatch(env, watchId);
  if (!watch) return;

  const pool = watch.poolType === null ? buildSimplePool(watch) : buildWeekendPool(watch, new Date());
  if (pool.length === 0) return;

  // Reservation happens before any pool/cursor state is touched, so a dead
  // day never advances the priority progress counter or rotation cursor for
  // nothing (mirrors the deleted weekendRotation.ts's documented ordering).
  const reservation = await reserveSerpApiCall(env);
  if (!reservation) return;

  let index: number;
  if (watch.poolType === "priority") {
    const progress = await getWatchPriorityProgressToday(env, watch.id);
    await incrementWatchPriorityProgressToday(env, watch.id);
    index = progress % pool.length;
  } else {
    index = await consumeCursor(env, watch.id, pool.length);
  }
  const combo = pool[index];

  const { offers, priceInsights } = await searchWithRetry(
    env,
    { origin: combo.origin, destination: combo.destination, dateOut: combo.dateOut, dateIn: combo.dateIn },
    reservation,
    `watch:${watch.id}`
  );
  if (!offers.length) {
    if (watch.reportEverySearch) {
      await sendSearchReport(env, watch, combo, { isDeal: false, note: `No flights found for ${combo.dateOut} to ${combo.dateIn}.` });
    }
    return;
  }

  const cheapest = offers.reduce((a, b) => (a.price < b.price ? a : b));
  await logPriceCheck(env, "watch", combo.origin, combo.destination, combo.dateOut, combo.dateIn, cheapest, true, priceInsights);

  const median = watch.medianThresholdPct !== null ? await getRollingMedian(env, combo.origin, combo.destination) : null;
  const googleFlagsLow = appliesGoogleLowSignal(watch.poolType, priceInsights?.priceLevel);

  if (!isDealHit(cheapest.price, watch, median, googleFlagsLow)) {
    if (watch.reportEverySearch) {
      await sendSearchReport(env, watch, combo, { isDeal: false, price: cheapest.price });
    }
    return;
  }

  // Resolve the real return-leg times/price on a hit, same pattern as
  // friendWatch.ts -- only spent now that there's an actual deal to send.
  let finalOffer = cheapest;
  if (cheapest.departureToken) {
    const returnReservation = await reserveSerpApiCall(env);
    if (returnReservation) {
      const { offers: returnOffers } = await searchWithRetry(
        env,
        { origin: combo.origin, destination: combo.destination, dateOut: combo.dateOut, dateIn: combo.dateIn },
        returnReservation,
        `watch:${watch.id}:return`,
        (searchParams, apiKey) => searchSerpApiReturnLeg(searchParams, cheapest.departureToken!, apiKey)
      );
      if (returnOffers.length) {
        finalOffer = returnOffers.reduce((a, b) => (a.price < b.price ? a : b));
      }
    }
  }

  if (!isDealHit(finalOffer.price, watch, median, googleFlagsLow)) {
    if (watch.reportEverySearch) {
      await sendSearchReport(env, watch, combo, { isDeal: false, price: finalOffer.price });
    }
    return;
  }

  const dedupeKey = `watch:${watch.id}:${combo.dateOut}:${combo.dateIn}:${Math.round(finalOffer.price)}`;
  await recordAlert(env, dedupeKey, "watch", combo.origin, combo.destination, combo.dateOut, combo.dateIn, finalOffer.price, finalOffer.source);

  const hasReturnLegData = finalOffer !== cheapest;
  const { subject, html } = renderAlertEmail({
    jobLabel: `${watch.name} (${combo.origin} to ${combo.destination})`,
    origin: combo.origin,
    destination: combo.destination,
    dateOut: combo.dateOut,
    dateIn: combo.dateIn,
    price: finalOffer.price,
    isDeal: true,
    dealPct: median !== null ? Math.round(((median - finalOffer.price) / median) * 100) : undefined,
    medianPrice: median ?? undefined,
    departureTime: cheapest.departureTime,
    arrivalTime: cheapest.arrivalTime,
    returnDepartureTime: hasReturnLegData ? finalOffer.departureTime : undefined,
    returnArrivalTime: hasReturnLegData ? finalOffer.arrivalTime : undefined,
  });
  await sendAlert(env, subject, html, watch.recipientEmail ?? ALERTS.toEmail, watch.bccEmail ?? undefined);
}

export async function runWatchesTick(env: Env): Promise<void> {
  const watches = await listActiveWatches(env);
  if (watches.length === 0) return;

  const weighted: WeightedWatch[] = watches.map((w) => ({ id: w.id, weight: w.priorityWeight }));
  const allocation = allocateCallsPerTick(weighted, CALLS_PER_TICK);

  for (const watch of watches) {
    const calls = allocation[watch.id] ?? 0;
    for (let i = 0; i < calls; i++) {
      // Isolated per watch so one watch's failure (e.g. a Resend error on
      // sendAlert) can't abort the whole tick and starve every watch after it.
      await runWatchOnce(env, watch.id).catch((err: unknown) => console.error("watch run failed", watch.id, err));
    }
  }
}
