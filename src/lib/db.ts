import type { Env } from "../env";
import type { FlightOffer, PriceInsights } from "../types";

/**
 * Marks a row as "the cheapest the calendar screen saw", not "a fare we
 * priced". Its own job_type rather than its own table: the shape is
 * identical, the retention is identical, and a migration for a column that
 * already exists would be ceremony.
 */
export const SCREEN_JOB_TYPE = "screen";

/**
 * Writes down what a calendar screen found, even when nothing was worth
 * confirming.
 *
 * Without this a watch whose cap sits far from the market spends a call
 * every sweep and leaves no trace: on 2026-12-12 the newest YVR-HKG price
 * stored was two months old while the route was being screened daily, so
 * there was no way to tell a cap that was nearly right from one that was
 * hopeless.
 *
 * Deliberately NOT counted by getRollingMedian -- see the query there. A
 * screen reports the cheapest date in a window; a median built from those
 * would mean "the best price" rather than "the usual price", and every real
 * deal would look ordinary against it.
 */
export async function logScreenObservation(
  env: Env,
  origin: string,
  destination: string,
  dateOut: string,
  dateIn: string | undefined,
  price: number,
  currency: string
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO price_checks (job_type, origin, destination, date_out, date_in, source,
       flight_numbers, price, currency, matched_target, checked_at)
     VALUES (?, ?, ?, ?, ?, 'serpapi-calendar', NULL, ?, ?, 0, ?)`
  )
    .bind(SCREEN_JOB_TYPE, origin, destination, dateOut, dateIn ?? null, price, currency,
          new Date().toISOString())
    .run();
}

export async function logPriceCheck(
  env: Env,
  jobType: string,
  origin: string,
  destination: string,
  dateOut: string,
  dateIn: string | undefined,
  offer: FlightOffer,
  matchedTarget: boolean,
  priceInsights?: PriceInsights
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO price_checks (job_type, origin, destination, date_out, date_in, source, flight_numbers, price, currency, matched_target, checked_at, google_price_level, google_typical_low, google_typical_high, google_lowest_price)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      jobType,
      origin,
      destination,
      dateOut,
      dateIn ?? null,
      offer.source,
      JSON.stringify(offer.flightNumbers),
      offer.price,
      offer.currency,
      matchedTarget ? 1 : 0,
      new Date().toISOString(),
      priceInsights?.priceLevel ?? null,
      priceInsights?.typicalPriceRange?.[0] ?? null,
      priceInsights?.typicalPriceRange?.[1] ?? null,
      priceInsights?.lowestPrice ?? null
    )
    .run();
}

/**
 * How far back a rolling median looks. Exported so the retention job can
 * assert it never prunes inside this window -- deleting history the median
 * still reads would silently change what "the usual price" means, and every
 * deal decision after it.
 */
export const MEDIAN_WINDOW_DAYS = 180;

/**
 * `currency` is not optional for a reason.
 *
 * Prices on one route can now be stored in several currencies, and this
 * number decides whether a fare is "below the usual". Mixing units would make
 * 640 EUR look cheaper than 900 CAD and nothing anywhere would report an
 * error -- the deal decision would simply be wrong. A route priced in a new
 * currency therefore has no median until it has its own history, which is the
 * accepted cost of quoting people in their own money without converting.
 */
export async function getRollingMedian(
  env: Env,
  origin: string,
  destination: string,
  currency: string,
  sinceDays = MEDIAN_WINDOW_DAYS
): Promise<number | null> {
  const since = new Date(Date.now() - sinceDays * 86400000).toISOString();
  const { results } = await env.DB.prepare(
    `SELECT price FROM price_checks
       WHERE origin = ? AND destination = ? AND currency = ? AND checked_at >= ?
         AND job_type != '${SCREEN_JOB_TYPE}'
       ORDER BY price`
  )
    .bind(origin, destination, currency, since)
    .all<{ price: number }>();
  if (!results.length) return null;
  const mid = Math.floor(results.length / 2);
  return results.length % 2 ? results[mid].price : (results[mid - 1].price + results[mid].price) / 2;
}

export async function getPriorityProgressToday(env: Env): Promise<number> {
  const day = new Date().toISOString().slice(0, 10);
  const row = await env.DB.prepare(`SELECT checked_count FROM priority_progress WHERE day = ?`)
    .bind(day)
    .first<{ checked_count: number }>();
  return row?.checked_count ?? 0;
}

export async function incrementPriorityProgressToday(env: Env): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  await env.DB.prepare(`INSERT OR IGNORE INTO priority_progress (day, checked_count) VALUES (?, 0)`).bind(day).run();
  await env.DB.prepare(`UPDATE priority_progress SET checked_count = checked_count + 1 WHERE day = ?`).bind(day).run();
}

export async function alreadyAlerted(env: Env, dedupeKey: string): Promise<boolean> {
  const row = await env.DB.prepare(`SELECT 1 FROM alerts_sent WHERE dedupe_key = ?`).bind(dedupeKey).first();
  return !!row;
}

export async function recordAlert(
  env: Env,
  dedupeKey: string,
  jobType: string,
  origin: string,
  destination: string,
  dateOut: string,
  dateIn: string | undefined,
  price: number,
  source: string
): Promise<void> {
  await env.DB.prepare(
    `INSERT OR IGNORE INTO alerts_sent (dedupe_key, job_type, origin, destination, date_out, date_in, price, source, sent_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(dedupeKey, jobType, origin, destination, dateOut, dateIn ?? null, price, source, new Date().toISOString())
    .run();
}
