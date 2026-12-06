import type { Env } from "../env";

/**
 * How many searches in a row must come back with no offers at all before a
 * route is treated as having no service.
 *
 * Three, not one: a single empty is ordinary -- one date pair sold out, or a
 * route that simply does not operate that day. Three empties across different
 * date pairs is the signature of a city pair nobody flies, which is the case
 * worth not paying for.
 */
export const DEAD_ROUTE_EMPTIES = 3;

/**
 * How long a condemned route stays condemned.
 *
 * Without this, a seasonal route or one restored after a schedule change
 * would stay dead until a human noticed and cleared it by hand. One retry
 * every two weeks costs a single call and lets the route resurrect itself.
 */
const COOLING_DAYS = 14;

export const routeKey = (origin: string, destination: string) => `${origin}-${destination}`;

/**
 * Records the outcome of one search.
 *
 * `foundAnything` is about the SEARCH, not about the price: an expensive
 * flight still proves the route exists, which is the only question this
 * table answers.
 */
export async function recordRouteResult(
  env: Env,
  origin: string,
  destination: string,
  foundAnything: boolean
): Promise<void> {
  if (foundAnything) {
    // Reset rather than delete: a route that has flickered before is worth
    // keeping a row for, and DELETE would lose that it was ever checked.
    await env.DB.prepare(
      `UPDATE route_health SET consecutive_empty = 0, last_empty_at = NULL
       WHERE origin = ? AND destination = ?`
    )
      .bind(origin, destination)
      .run();
    return;
  }

  await env.DB.prepare(
    `INSERT INTO route_health (origin, destination, consecutive_empty, last_empty_at)
     VALUES (?, ?, 1, ?)
     ON CONFLICT(origin, destination) DO UPDATE SET
       consecutive_empty = consecutive_empty + 1,
       last_empty_at = excluded.last_empty_at`
  )
    .bind(origin, destination, new Date().toISOString())
    .run();
}

/**
 * Routes to skip this tick, as "ORIGIN-DEST" keys.
 *
 * Read once per tick and passed down, rather than queried per combo: a sweep
 * considers many combos and they collapse onto few routes.
 */
export async function deadRoutes(env: Env): Promise<Set<string>> {
  const cutoff = new Date(Date.now() - COOLING_DAYS * 86_400_000).toISOString();
  const { results } = await env.DB.prepare(
    `SELECT origin, destination FROM route_health
     WHERE consecutive_empty >= ? AND last_empty_at IS NOT NULL AND last_empty_at > ?`
  )
    .bind(DEAD_ROUTE_EMPTIES, cutoff)
    .all<{ origin: string; destination: string }>();

  return new Set((results ?? []).map((r) => routeKey(r.origin, r.destination)));
}
