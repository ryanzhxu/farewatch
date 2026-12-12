import type { Env } from "../env";
import { DEFAULT_CURRENCY, toCurrency } from "./currency";
import type { NormalizedWatch } from "../jobs/watchPool";
import { resolveCountryCities, canonicalCountryName } from "./countries";

export interface WatchInput {
  name: string;
  origin: string;
  destinationType: "cities" | "country";
  // For "cities": every city code in the watch. For "country": a single-element
  // array holding just the country name (kept as string[] either way so the
  // admin form always serializes the same shape).
  destinations: string[];
  // Subset of `destinations` that are "nearby" -- only meaningful for "cities".
  nearbyCodes?: string[];
  departStart: string;
  departEnd: string;
  returnStart: string;
  returnEnd: string;
  maxPriceCad: number;
  /** The code SerpApi is asked to quote in. Defaults to CAD. */
  currency?: string;
  alwaysLink?: boolean;
  recipientEmail?: string;
  bccEmail?: string;
  priorityWeight: number;
  requireSaturdayArrival?: boolean;
  // Trip length in nights. Both null means "any length the windows allow".
  tripLengthMin?: number | null;
  tripLengthMax?: number | null;
  tripType?: "return" | "one_way";
  medianThresholdPct?: number;
  poolType?: "priority" | "regular";
  reportEverySearch?: boolean;
}

interface WatchRow {
  id: string;
  name: string;
  origin: string;
  destination_type: string;
  destinations: string;
  depart_start: string;
  depart_end: string;
  return_start: string;
  return_end: string;
  max_price_cad: number;
  recipient_email: string | null;
  bcc_email: string | null;
  priority_weight: number;
  active: number;
  require_saturday_arrival: number;
  median_threshold_pct: number | null;
  pool_type: string | null;
  trip_type: string | null;
  trip_length_min: number | null;
  trip_length_max: number | null;
  report_every_search: number;
  unsubscribe_token: string | null;
  public_ref: string | null;
  client_ref: string | null;
  client_id: number | null;
  currency: string | null;
  max_calls_per_day: number | null;
  always_link: number | null;
}

export type Watch = NormalizedWatch & {
  name: string;
  active: boolean;
  recipientEmail: string | null;
  bccEmail: string | null;
  priorityWeight: number;
  // The original destinationType/country, not the resolved `cities` list --
  // needed so the admin page's edit form can be repopulated correctly for a
  // "country" watch (cities alone can't be told apart from an explicit list).
  destinationType: "cities" | "country";
  country: string | null;
  // Random per-watch token backing the unsubscribe link in alert emails.
  // Null only for rows written before migration 0007 and not yet backfilled.
  unsubscribeToken: string | null;
  // Short, human-facing handles. Cosmetic only -- never used for lookup or
  // authorisation, unlike unsubscribeToken, which is a credential.
  searchRef: string | null;
  clientRef: string | null;
  // The clients row behind this watch. Needed to reach the passcode that
  // guards editing; null for the owner's own watches, which have no client.
  clientId: number | null;
  /** Absolute ceiling on calls a day. Null means the slider alone decides. */
  maxCallsPerDay: number | null;
  /** Show the flight link on this watch's emails even when it is not a deal. */
  alwaysLink: boolean;
};

function destinationsColumn(input: WatchInput): string {
  if (input.destinationType === "country") return JSON.stringify(canonicalCountryName(input.destinations[0]));
  const nearby = new Set(input.nearbyCodes ?? []);
  return JSON.stringify(input.destinations.map((code) => ({ code, nearby: nearby.has(code) })));
}

function normalizeRow(row: WatchRow): Watch {
  const isCountry = row.destination_type === "country";
  const country = isCountry ? canonicalCountryName(JSON.parse(row.destinations) as string) : null;
  const cities = isCountry
    ? resolveCountryCities(country!).map((code) => ({ code, nearby: false }))
    : (JSON.parse(row.destinations) as { code: string; nearby: boolean }[]);

  return {
    id: row.id,
    name: row.name,
    origin: row.origin,
    cities,
    destinationType: isCountry ? "country" : "cities",
    country,
    departStart: row.depart_start,
    departEnd: row.depart_end,
    returnStart: row.return_start,
    returnEnd: row.return_end,
    maxPriceCad: row.max_price_cad,
    recipientEmail: row.recipient_email,
    bccEmail: row.bcc_email,
    priorityWeight: row.priority_weight,
    active: row.active === 1,
    requireSaturdayArrival: row.require_saturday_arrival === 1,
    medianThresholdPct: row.median_threshold_pct,
    poolType: row.pool_type === "priority" || row.pool_type === "regular" ? row.pool_type : null,
    tripType: row.trip_type === "one_way" ? "one_way" : "return",
    tripLengthMin: row.trip_length_min ?? null,
    tripLengthMax: row.trip_length_max ?? null,
    reportEverySearch: row.report_every_search === 1,
    unsubscribeToken: row.unsubscribe_token,
    searchRef: row.public_ref,
    clientRef: row.client_ref,
    clientId: row.client_id ?? null,
    currency: row.currency ?? DEFAULT_CURRENCY,
    maxCallsPerDay: row.max_calls_per_day ?? null,
    alwaysLink: row.always_link === 1,
  };
}

export async function listActiveWatches(env: Env): Promise<Watch[]> {
  const { results } = await env.DB.prepare(`SELECT w.*, c.public_ref AS client_ref FROM watches w LEFT JOIN clients c ON c.id = w.client_id WHERE w.active = 1`).all<WatchRow>();
  return results.map(normalizeRow);
}

export async function listAllWatches(env: Env): Promise<Watch[]> {
  const { results } = await env.DB.prepare(`SELECT w.*, c.public_ref AS client_ref FROM watches w LEFT JOIN clients c ON c.id = w.client_id ORDER BY w.created_at`).all<WatchRow>();
  return results.map(normalizeRow);
}

export async function getWatch(env: Env, id: string): Promise<Watch | null> {
  const row = await env.DB.prepare(`SELECT w.*, c.public_ref AS client_ref FROM watches w LEFT JOIN clients c ON c.id = w.client_id WHERE w.id = ?`).bind(id).first<WatchRow>();
  return row ? normalizeRow(row) : null;
}

// Four uppercase hex characters. Short enough to read aloud; collisions are
// cosmetic because nothing resolves a ref, but the unique indexes make them
// impossible anyway, so the caller retries.
function randomRef(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(2)))
    .map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

/**
 * A reference nothing else is using.
 *
 * Four hex characters is 65,536 values and the column is UNIQUE, so the
 * chance of a clash on any insert is the number of existing rows over 65,536
 * -- small, never zero, and growing with the table. Without this, that clash
 * is not a cosmetic nuisance: the INSERT throws, and approving a request
 * fails with a database error for no reason the operator can see.
 *
 * Checked rather than caught, because the insert that would fail also writes
 * the client and the token, and D1 has no transaction to roll those back.
 */
async function unusedRef(env: Env, table: "watches" | "clients"): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const ref = randomRef();
    const clash = await env.DB.prepare(
      table === "watches"
        ? `SELECT 1 FROM watches WHERE public_ref = ?`
        : `SELECT 1 FROM clients WHERE public_ref = ?`
    )
      .bind(ref)
      .first();
    if (!clash) return ref;
  }
  // Eight clashes in a row means the space is genuinely crowded, not that we
  // were unlucky. Saying so beats looping forever.
  throw new Error("could not find an unused public_ref after 8 attempts");
}

// A client is a person, not a row: two searches from the same address share
// one. Matching is on a normalised address because case and padding would
// otherwise split one human into several.
async function findOrCreateClient(env: Env, email: string | null): Promise<number | null> {
  const normalised = (email ?? "").trim().toLowerCase() || "(owner)";
  const found = await env.DB.prepare(`SELECT id FROM clients WHERE email_normalised = ?`)
    .bind(normalised).first<{ id: number }>();
  if (found) return found.id;

  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await env.DB.prepare(
        `INSERT INTO clients (public_ref, email, email_normalised, created_at) VALUES (?, ?, ?, ?)`
      ).bind(await unusedRef(env, "clients"), email, normalised, new Date().toISOString()).run();
      break;
    } catch {
      // Either the ref collided (retry with a new one) or another write won
      // the race on email_normalised, in which case the SELECT below finds it.
    }
  }
  const row = await env.DB.prepare(`SELECT id FROM clients WHERE email_normalised = ?`)
    .bind(normalised).first<{ id: number }>();
  return row?.id ?? null;
}

export async function createWatch(env: Env, input: WatchInput): Promise<string> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const clientId = await findOrCreateClient(env, input.recipientEmail ?? null);
  await env.DB.prepare(
    `INSERT INTO watches (id, name, origin, destination_type, destinations, depart_start, depart_end, return_start, return_end, max_price_cad, recipient_email, bcc_email, priority_weight, active, require_saturday_arrival, median_threshold_pct, pool_type, trip_type, trip_length_min, trip_length_max, report_every_search, always_link, unsubscribe_token, client_id, public_ref, currency, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      input.name,
      input.origin,
      input.destinationType,
      destinationsColumn(input),
      input.departStart,
      input.departEnd,
      input.returnStart,
      input.returnEnd,
      input.maxPriceCad,
      input.recipientEmail ?? null,
      input.bccEmail ?? null,
      input.priorityWeight,
      input.requireSaturdayArrival ? 1 : 0,
      input.medianThresholdPct ?? null,
      input.poolType ?? null,
      input.tripType ?? "return",
      input.tripLengthMin ?? null,
      input.tripLengthMax ?? null,
      input.reportEverySearch ? 1 : 0,
      input.alwaysLink ? 1 : 0,
      crypto.randomUUID().replace(/-/g, ""),
      clientId,
      await unusedRef(env, "watches"),
      toCurrency(input.currency),
      now,
      now
    )
    .run();
  return id;
}

/**
 * The top of the admin slider.
 *
 * Six because the budget is six calls a tick: a watch at the maximum beside
 * five at the minimum already takes about half the day, which is as lopsided
 * as a distribution should get before Pause is the honest answer instead.
 */
export const MAX_PRIORITY_WEIGHT = 6;

/** Just the ceiling. Null clears it. */
export async function setWatchMaxCallsPerDay(
  env: Env, id: string, maxCallsPerDay: number | null
): Promise<void> {
  await env.DB.prepare(`UPDATE watches SET max_calls_per_day = ?, updated_at = ? WHERE id = ?`)
    .bind(maxCallsPerDay, new Date().toISOString(), id)
    .run();
}

/** Just the weight. The slider drags; it must not rewrite anything else. */
export async function setWatchWeight(env: Env, id: string, weight: number): Promise<void> {
  await env.DB.prepare(`UPDATE watches SET priority_weight = ?, updated_at = ? WHERE id = ?`)
    .bind(weight, new Date().toISOString(), id)
    .run();
}

export async function updateWatch(env: Env, id: string, input: WatchInput): Promise<void> {
  const clientId = await findOrCreateClient(env, input.recipientEmail ?? null);
  await env.DB.prepare(
    `UPDATE watches SET name = ?, origin = ?, destination_type = ?, destinations = ?, depart_start = ?, depart_end = ?, return_start = ?, return_end = ?, max_price_cad = ?, recipient_email = ?, bcc_email = ?, priority_weight = ?, require_saturday_arrival = ?, median_threshold_pct = ?, pool_type = ?, trip_type = ?, trip_length_min = ?, trip_length_max = ?, report_every_search = ?, always_link = COALESCE(?, always_link), client_id = ?, currency = COALESCE(?, currency), updated_at = ?
     WHERE id = ?`
  )
    .bind(
      input.name,
      input.origin,
      input.destinationType,
      destinationsColumn(input),
      input.departStart,
      input.departEnd,
      input.returnStart,
      input.returnEnd,
      input.maxPriceCad,
      input.recipientEmail ?? null,
      input.bccEmail ?? null,
      input.priorityWeight,
      input.requireSaturdayArrival ? 1 : 0,
      input.medianThresholdPct ?? null,
      input.poolType ?? null,
      input.tripType ?? "return",
      input.tripLengthMin ?? null,
      input.tripLengthMax ?? null,
      input.reportEverySearch ? 1 : 0,
      input.alwaysLink === undefined ? null : (input.alwaysLink ? 1 : 0),
      clientId,
      // NULL keeps what is stored -- see the COALESCE above. The admin form
      // does not send a currency, and resetting a EUR watch to dollars
      // because its owner edited the price cap would be silent and wrong.
      input.currency === undefined ? null : toCurrency(input.currency),
      new Date().toISOString(),
      id
    )
    .run();
}

export async function setWatchActive(env: Env, id: string, active: boolean): Promise<void> {
  await env.DB.prepare(`UPDATE watches SET active = ?, updated_at = ? WHERE id = ?`)
    .bind(active ? 1 : 0, new Date().toISOString(), id)
    .run();
}

export async function deleteWatch(env: Env, id: string): Promise<void> {
  await env.DB.prepare(`DELETE FROM watches WHERE id = ?`).bind(id).run();
}

export async function getWatchPriorityProgressToday(env: Env, watchId: string): Promise<number> {
  const day = new Date().toISOString().slice(0, 10);
  const row = await env.DB.prepare(`SELECT checked_count FROM watch_priority_progress WHERE day = ? AND watch_id = ?`)
    .bind(day, watchId)
    .first<{ checked_count: number }>();
  return row?.checked_count ?? 0;
}

export async function incrementWatchPriorityProgressToday(env: Env, watchId: string): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  await env.DB.prepare(`INSERT OR IGNORE INTO watch_priority_progress (day, watch_id, checked_count) VALUES (?, ?, 0)`)
    .bind(day, watchId)
    .run();
  await env.DB.prepare(`UPDATE watch_priority_progress SET checked_count = checked_count + 1 WHERE day = ? AND watch_id = ?`)
    .bind(day, watchId)
    .run();
}

// Looks up the watch an unsubscribe link belongs to. The token is a stored
// random value rather than a signature, so there is nothing to verify -- either
// a row owns it or the link is not ours.
export async function findWatchByUnsubscribeToken(env: Env, token: string): Promise<Watch | null> {
  if (!token) return null;
  const row = await env.DB.prepare(`SELECT w.*, c.public_ref AS client_ref FROM watches w LEFT JOIN clients c ON c.id = w.client_id WHERE w.unsubscribe_token = ?`).bind(token).first<WatchRow>();
  return row ? normalizeRow(row) : null;
}

// Honouring an unsubscribe does two things, and both matter: the watch stops
// running, and the recipient address is cleared. Pausing alone would leave the
// address in place, so resuming the watch later would silently start mailing
// someone who asked to be left alone.
/**
 * Erases the person behind an unsubscribe token: every watch they have, their
 * client record, and their request history.
 *
 * This replaces the old deactivate-and-null behaviour. That kept the clients
 * row -- and the address in it -- so it stopped the mail without ever
 * forgetting anyone, which is not erasure and could not be described as such.
 *
 * It erases EVERY watch for that person, not just the one whose link was
 * clicked. That is the chosen behaviour, and the confirmation page has to say
 * so plainly, because someone watching three routes would otherwise expect to
 * lose one. The GET/POST split is what makes this safe: following the link
 * only shows the page, and nothing happens until the button is pressed.
 *
 * price_checks are deliberately kept. They record a route, a date and a
 * price -- no name, no address -- and they feed the rolling median every
 * other watch depends on. Deleting them would degrade the product for
 * everyone else while removing nothing personal.
 */
export async function eraseByToken(env: Env, token: string): Promise<boolean> {
  if (!token) return false;

  const watch = await env.DB.prepare(
    `SELECT client_id, recipient_email FROM watches WHERE unsubscribe_token = ?`
  )
    .bind(token)
    .first<{ client_id: number | null; recipient_email: string | null }>();
  if (!watch) return false;

  const normalised = (watch.recipient_email ?? "").trim().toLowerCase();

  // Ordered so nothing is left orphaned if a later statement fails: watches
  // reference the client, so they go first.
  await env.DB.batch([
    watch.client_id !== null
      ? env.DB.prepare(`DELETE FROM watches WHERE client_id = ?`).bind(watch.client_id)
      : env.DB.prepare(`DELETE FROM watches WHERE unsubscribe_token = ?`).bind(token),
    env.DB.prepare(`DELETE FROM requests WHERE lower(trim(email)) = ?`).bind(normalised),
    watch.client_id !== null
      ? env.DB.prepare(`DELETE FROM clients WHERE id = ?`).bind(watch.client_id)
      : env.DB.prepare(`SELECT 1`),
  ]);

  return true;
}
