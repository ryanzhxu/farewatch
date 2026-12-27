import type { Env } from "../env";
import type { FlightOffer, PriceInsights } from "../types";
import { ensurePasscodeForClient } from "../lib/editAccess";
import { tickIndexForHour } from "../config";
import { ALERTS, ownerEmail, CALLS_PER_TICK, CALENDAR_SCREENING_ENABLED } from "../config";
import {
  sweepStrategy,
  sweepCallCost,
  screenCalendarPoints,
  pickCalendarCandidate,
  type CalendarPlan,
} from "./calendarPlan";
import { searchSerpApiCalendar } from "../providers/serpapiCalendar";
import {
  buildSimplePool,
  buildWeekendPool,
  isDealHit,
  appliesGoogleLowSignal,
  comboKey,
  shareableCombos,
  simplePoolSize,
  type WatchCombo,
  type NormalizedWatch,
} from "./watchPool";
import { allocateCallsPerTick, type WeightedWatch } from "../lib/watchBudget";
import { reserveSerpApiCall, searchWithRetry, callWithAccountFallback } from "../lib/quota";
import { recordRouteResult, deadRoutes, routeKey } from "../lib/routeHealth";
import { searchSerpApiReturnLeg } from "../providers/serpapi";
import { logPriceCheck, logScreenObservation, recordAlert, getRollingMedian } from "../lib/db";
import { consumeCursor } from "../lib/rotationCursor";
import { renderAlertEmail, sendAlert, type AlertEmailFields } from "../lib/email";
import { getWatchAllFlights } from "../lib/settings";
import {
  listActiveWatches,
  getWatch,
  type Watch,
  getWatchPriorityProgressToday,
  incrementWatchPriorityProgressToday,
} from "../lib/watches";

// Who a message is for. The ONLY behavioural difference between the two is
// the unsubscribe link: a client needs one, and the owner must not be handed
// a link that silently unsubscribes their friend. Template, subject and
// reference are identical, so there is one construction site rather than two
// that drift apart.
type Audience = "client" | "owner";

async function deliverWatchEmail(
  env: Env,
  watch: Watch,
  fields: Omit<AlertEmailFields, "ref" | "unsubscribeUrl">,
  audience: Audience
): Promise<void> {
  const ref = watch.clientRef && watch.searchRef ? `FW-${watch.clientRef}-${watch.searchRef}` : undefined;
  const unsubscribeUrl =
    audience === "client" && watch.recipientEmail && watch.unsubscribeToken
      ? `${ALERTS.publicBaseUrl}/u/${watch.unsubscribeToken}`
      : undefined;

  // Same token the unsubscribe link uses, so the two halves of the footer
  // cannot disagree about which search they mean. The code is looked up only
  // for a client's own mail; the owner's copies carry neither.
  const edit = unsubscribeUrl && watch.clientId != null
    ? {
        editUrl: `${ALERTS.publicBaseUrl}/edit/${watch.unsubscribeToken}`,
        passcode: await ensurePasscodeForClient(env, watch.clientId),
      }
    : {};

  const { subject, html } = renderAlertEmail({ ...fields, ref, unsubscribeUrl, ...edit });

  if (audience === "owner") {
    await sendAlert(env, subject, html, ownerEmail(env));
    return;
  }

  // The owner is BCC'd on the client's message rather than sent a second,
  // owner-flavoured one: a single Resend call, and the copy that lands in the
  // owner's inbox is byte-identical to what the client received.
  const owner = ownerEmail(env);
  const to = watch.recipientEmail ?? owner;
  const bcc =
    to === owner
      ? watch.bccEmail ?? undefined
      : [watch.bccEmail, owner].filter((e): e is string => Boolean(e));
  await sendAlert(env, subject, html, to, bcc);
}

// A "checked, nothing found" report. Owner-only: a friend watching their own
// trip should not receive no-deal noise, and only the owner opts a watch into
// reportEverySearch.
async function sendSearchReport(
  env: Env,
  watch: Watch,
  combo: WatchCombo,
  result: { isDeal: false; note?: string; price?: number; searchWindowTripDays?: number },
  screenedByCalendar = false
): Promise<void> {
  await deliverWatchEmail(env, watch, {
    jobLabel: `${combo.origin} to ${combo.destination}`,
    origin: combo.origin,
    destination: combo.destination,
    dateOut: combo.dateOut,
    dateIn: combo.dateIn,
    isDeal: false,
    note: result.note,
    price: result.price,
    // The status report is exactly the email this option exists for: it
    // names a price and otherwise leaves you with nowhere to go.
    alwaysLink: watch.alwaysLink,
    currency: watch.currency,
    screenedByCalendar,
    searchWindowTripDays: result.searchWindowTripDays,
  }, "owner");
}

// One tick's paid-for searches, keyed by comboKey. A watch whose pool contains
// a key another watch already bought this tick gets scored off that response
// for free -- it is seconds old, so no stale price ever drives a decision.
interface TickSearch {
  combo: WatchCombo;
  offers: FlightOffer[];
  priceInsights?: PriceInsights;
  paidByWatchId: string;
}

// A watch can only collide with the other calls in its own tick, so skipping
// further than that can never find anything new to avoid.
const MAX_COVERED_SKIPS = CALLS_PER_TICK;

// `allowReports` is false on the shared path: reportEverySearch means "tell me
// about the searches this watch paid for", and firing it for every borrowed
// result would multiply the owner's inbox by the number of overlapping watches.
async function evaluateForWatch(
  env: Env,
  watch: Watch,
  combo: WatchCombo,
  offers: FlightOffer[],
  priceInsights: PriceInsights | undefined,
  allowReports: boolean,
  screenedByCalendar = false
): Promise<void> {
  // The owner's global override folded in once per evaluation: a watch
  // reports every search either because it says so itself, or because the
  // owner has asked to watch everything, everywhere.
  const reportEverySearch = watch.reportEverySearch || (await getWatchAllFlights(env));

  if (!offers.length) {
    if (reportEverySearch && allowReports) {
      await sendSearchReport(env, watch, combo, { isDeal: false, note: `No flights found for ${combo.dateOut} to ${combo.dateIn}.` }, screenedByCalendar);
    }
    return;
  }

  const cheapest = offers.reduce((a, b) => (a.price < b.price ? a : b));
  const median = watch.medianThresholdPct !== null ? await getRollingMedian(env, combo.origin, combo.destination, watch.currency) : null;
  const googleFlagsLow = appliesGoogleLowSignal(watch.poolType, priceInsights?.priceLevel);

  if (!isDealHit(cheapest.price, watch, median, googleFlagsLow)) {
    if (reportEverySearch && allowReports) {
      await sendSearchReport(env, watch, combo, { isDeal: false, price: cheapest.price }, screenedByCalendar);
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
        { origin: combo.origin, destination: combo.destination, dateOut: combo.dateOut, dateIn: combo.dateIn, currency: watch.currency },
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
    if (reportEverySearch && allowReports) {
      await sendSearchReport(env, watch, combo, { isDeal: false, price: finalOffer.price }, screenedByCalendar);
    }
    return;
  }

  const dedupeKey = `watch:${watch.id}:${combo.dateOut}:${combo.dateIn}:${Math.round(finalOffer.price)}`;
  await recordAlert(env, dedupeKey, "watch", combo.origin, combo.destination, combo.dateOut, combo.dateIn, finalOffer.price, finalOffer.source);

  const hasReturnLegData = finalOffer !== cheapest;
  await deliverWatchEmail(env, watch, {
    jobLabel: `${combo.origin} to ${combo.destination}`,
    origin: combo.origin,
    destination: combo.destination,
    dateOut: combo.dateOut,
    dateIn: combo.dateIn,
    price: finalOffer.price,
    isDeal: true,
    medianPrice: median ?? undefined,
    departureTime: cheapest.departureTime,
    arrivalTime: cheapest.arrivalTime,
    returnDepartureTime: hasReturnLegData ? finalOffer.departureTime : undefined,
    returnArrivalTime: hasReturnLegData ? finalOffer.arrivalTime : undefined,
    // Per leg, from the call that actually describes that leg: the first
    // search returns outbound options only, the departure_token follow-up
    // returns the return leg. Without the second call the return is genuinely
    // unknown, and undefined renders nothing rather than claiming nonstop.
    currency: watch.currency,
    alwaysLink: watch.alwaysLink,
    outboundStops: cheapest.stops,
    outboundLayovers: cheapest.layovers,
    returnStops: hasReturnLegData ? finalOffer.stops : undefined,
    returnLayovers: hasReturnLegData ? finalOffer.layovers : undefined,
    // Same source and the same per-leg rule as the stops above.
    outboundTotalMinutes: cheapest.totalMinutes,
    outboundFlightNumbers: cheapest.flightNumbers,
    returnTotalMinutes: hasReturnLegData ? finalOffer.totalMinutes : undefined,
    returnFlightNumbers: hasReturnLegData ? finalOffer.flightNumbers : undefined,
    screenedByCalendar,
  }, "client");
}

// Counting without allocating. Weekend pools are small and irregular enough
// that building them is still the honest way to size them; simple pools are
// the ones that explode.
function cheapPoolSize(watch: NormalizedWatch): number {
  return watch.poolType === null ? simplePoolSize(watch) : buildWeekendPool(watch, new Date()).length;
}

function poolFor(watch: Watch): WatchCombo[] {
  return watch.poolType === null ? buildSimplePool(watch) : buildWeekendPool(watch, new Date());
}

// One tick's worth of calendar screening: spend a single call on one
// (route, trip length, <=180-day window) query, then spend a second call only
// if something in the returned price series looks like a deal. A sweep that
// finds nothing promising costs one call instead of one per date pair, which
// is the whole point.
//
// Deliberately does not take part in the tick's `searched` sharing map. That
// map keys outbound SerpApiSearchResults by comboKey so two watches can split
// one paid search; a calendar response is a different shape covering many
// combos at once, and forcing it in would let a watch be scored off a price
// series it never requested. The stage-two call is a normal google_flights
// search, so it still produces genuine offers for the alert email.
async function runCalendarSweepOnce(env: Env, watch: Watch, plan: CalendarPlan): Promise<void> {
  const reservation = await reserveSerpApiCall(env);
  if (!reservation) return;

  const query = plan.queries[await consumeCursor(env, watch.id, plan.queries.length)];
  const points = await callWithAccountFallback(
    env,
    reservation,
    `watch:${watch.id}:calendar`,
    (apiKey) => searchSerpApiCalendar(query, apiKey),
    () => []
  );

  // For a weekend pool, buildWeekendPool stays the authority on which date
  // pairs belong: the calendar returns every departure in the range, and only
  // the Fridays (plus nearby-city Saturdays) are wanted. Screening by
  // membership rather than by a weekday rule re-derived here means the two can
  // never drift apart.
  const allowed =
    watch.poolType === "regular" ? new Set(poolFor(watch).map(comboKey)) : undefined;
  const screened = screenCalendarPoints(watch, query.destination, points, allowed);
  const candidate = pickCalendarCandidate(watch, screened);

  // Write down the cheapest the screen saw, whether or not it is worth
  // confirming. The call has been spent either way, and without this a watch
  // whose cap sits far from the market leaves no trace at all -- which is how
  // the newest YVR-HKG price in the database came to be two months old while
  // the route was screened every day.
  const cheapestSeen = screened.length
    ? screened.reduce((a, b) => (a.price < b.price ? a : b))
    : null;
  if (cheapestSeen) {
    await logScreenObservation(env, query.origin, query.destination,
      cheapestSeen.combo.dateOut, cheapestSeen.combo.dateIn, cheapestSeen.price,
      watch.currency);
  }

  if (!candidate) {
    if (watch.reportEverySearch || (await getWatchAllFlights(env))) {
      // Name the date pair the quoted figure belongs to, so there is something
      // to link to. Only a screen that priced nothing falls back to the window.
      const combo = cheapestSeen?.combo ?? { watchId: watch.id, origin: query.origin, destination: query.destination, dateOut: query.rangeStart, dateIn: query.rangeEnd };
      await sendSearchReport(env, watch, combo, {
        isDeal: false,
        price: cheapestSeen?.price,
        note: query.tripLengthDays === null
          ? `Screened ${screened.length} departure date(s) one way, ${query.rangeStart} to ${query.rangeEnd}. Nothing near the cap.`
          : `Screened ${screened.length} date pair(s) for a ${query.tripLengthDays}-day trip, ${query.rangeStart} to ${query.rangeEnd}. Nothing near the cap.`,
        // rangeStart/rangeEnd are the window screened, NOT an itinerary. Saying
        // so keeps the email from rendering a 180-day window as DEPART and RETURN.
        searchWindowTripDays: cheapestSeen ? undefined : query.tripLengthDays ?? undefined,
      }, true);
    }
    return;
  }

  // Stage two: price the one promising date pair for real, so the alert email
  // and price_checks row carry genuine itinerary data rather than a screening
  // estimate. Only this response is ever logged -- writing all 180 screened
  // points would change what getRollingMedian means (lowest-in-window rather
  // than cheapest-for-this-date-pair) and corrupt medianThresholdPct alerting.
  const second = await reserveSerpApiCall(env);
  if (!second) return;

  const { offers, priceInsights } = await searchWithRetry(
    env,
    { origin: candidate.combo.origin, destination: candidate.combo.destination, dateOut: candidate.combo.dateOut, dateIn: candidate.combo.dateIn },
    second,
    `watch:${watch.id}:calendar-confirm`
  );

  if (offers.length) {
    const cheapest = offers.reduce((a, b) => (a.price < b.price ? a : b));
    await logPriceCheck(env, "watch", candidate.combo.origin, candidate.combo.destination, candidate.combo.dateOut, candidate.combo.dateIn, cheapest, true, priceInsights);
  }

  await evaluateForWatch(env, watch, candidate.combo, offers, priceInsights, true, true);
}

// Spends exactly one SerpApi call for `watchId`. `searched` carries the tick's
// already-bought searches; this call steps past them so the budget always buys
// ground nobody has covered yet, falling back to a re-search if the whole skip
// window is covered (an idle call would waste scarcer quota than a repeat).
export async function runWatchOnce(env: Env, watchId: string, searched = new Map<string, TickSearch>()): Promise<void> {
  const watch = await getWatch(env, watchId);
  if (!watch) return;

  // The only branch that can divert a watch off the path below. With
  // CALENDAR_SCREENING_ENABLED false this always returns "direct", so
  // everything after it is reached exactly as before.
  const strategy = sweepStrategy(watch, CALENDAR_SCREENING_ENABLED);
  if (strategy.kind === "calendar") {
    return runCalendarSweepOnce(env, watch, strategy.plan);
  }

  // A route that has returned nothing three searches running has no service,
  // and re-searching it costs a SerpApi call to learn the same thing again.
  // Filtered BEFORE the reservation, so a watch whose every destination is
  // dead spends nothing at all rather than reserving and then idling.
  const dead = await deadRoutes(env);
  const pool = poolFor(watch).filter((c) => !dead.has(routeKey(c.origin, c.destination)));
  if (pool.length === 0) return;

  // Reservation happens before any pool/cursor state is touched, so a dead
  // day never advances the priority progress counter or rotation cursor for
  // nothing (mirrors the deleted weekendRotation.ts's documented ordering).
  const reservation = await reserveSerpApiCall(env);
  if (!reservation) return;

  const nextIndex = async (): Promise<number> => {
    if (watch.poolType === "priority") {
      const progress = await getWatchPriorityProgressToday(env, watch.id);
      await incrementWatchPriorityProgressToday(env, watch.id);
      return progress % pool.length;
    }
    return consumeCursor(env, watch.id, pool.length);
  };

  let combo = pool[await nextIndex()];
  for (let skipped = 0; skipped < MAX_COVERED_SKIPS && searched.has(comboKey(combo)); skipped++) {
    combo = pool[await nextIndex()];
  }

  const { offers, priceInsights } = await searchWithRetry(
    env,
    { origin: combo.origin, destination: combo.destination, dateOut: combo.dateOut, dateIn: combo.dateIn, currency: watch.currency },
    reservation,
    `watch:${watch.id}`
  );
  searched.set(comboKey(combo), { combo, offers, priceInsights, paidByWatchId: watch.id });
  // An expensive flight still proves the route exists, which is the only
  // question route_health answers -- so this keys off the search returning
  // ANYTHING, not off the price being good.
  await recordRouteResult(env, combo.origin, combo.destination, offers.length > 0);

  if (offers.length) {
    const cheapest = offers.reduce((a, b) => (a.price < b.price ? a : b));
    // Logged once per paid search, never on the shared path -- a second row for
    // the same response would skew the rolling median both watches read from.
    await logPriceCheck(env, "watch", combo.origin, combo.destination, combo.dateOut, combo.dateIn, cheapest, true, priceInsights);
  }

  await evaluateForWatch(env, watch, combo, offers, priceInsights, true);
}

export async function runWatchesTick(env: Env): Promise<void> {
  const watches = await listActiveWatches(env);
  if (watches.length === 0) return;

  // poolSize is the REAL cost of a full sweep under the strategy each watch
  // will actually use, so the allocator stops reserving budget a small watch
  // cannot spend. See allocateCallsPerTick.
  const weighted: WeightedWatch[] = watches.map((w) => ({
    id: w.id,
    weight: w.priorityWeight,
    maxPerDay: w.maxCallsPerDay,
    poolSize: sweepCallCost(w, CALENDAR_SCREENING_ENABLED, cheapPoolSize),
  }));
  // Which of the day's ticks this is, as an ORDINAL (0..6) rather than the
  // clock hour. The allocator carries fractional shares forward tick by tick,
  // so a gap of three or four between indices skips the credit a small watch
  // was accumulating -- measured as the 3-call watch getting nothing all day.
  // Derived rather than stored: a counter would drift the moment a tick was
  // missed.
  const tickIndex = tickIndexForHour(new Date().getUTCHours());
  const allocation = allocateCallsPerTick(weighted, CALLS_PER_TICK, tickIndex);

  // Phase 1 -- spend the tick's calls, never twice on the same search.
  const searched = new Map<string, TickSearch>();
  for (const watch of watches) {
    const calls = allocation[watch.id] ?? 0;
    for (let i = 0; i < calls; i++) {
      // Isolated per watch so one watch's failure (e.g. a Resend error on
      // sendAlert) can't abort the whole tick and starve every watch after it.
      await runWatchOnce(env, watch.id, searched).catch((err: unknown) => console.error("watch run failed", watch.id, err));
    }
  }

  // Phase 2 -- score every watch against the searches its neighbours paid for,
  // spending no further calls. This is where one search serves two trips.
  const searchedKeys = new Set(searched.keys());
  for (const watch of watches) {
    const ownKeys = new Set([...searched.values()].filter((s) => s.paidByWatchId === watch.id).map((s) => comboKey(s.combo)));
    for (const combo of shareableCombos(poolFor(watch), searchedKeys, ownKeys)) {
      const shared = searched.get(comboKey(combo))!;
      await evaluateForWatch(env, watch, combo, shared.offers, shared.priceInsights, false).catch((err: unknown) =>
        console.error("shared evaluation failed", watch.id, err)
      );
    }
  }
}
