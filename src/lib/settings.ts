import type { Env } from "../env";

/**
 * The owner's "watch everything" override: email me after every search, for
 * every watch, regardless of that watch's own reportEverySearch setting.
 *
 * Global rather than per-watch, so it has one row rather than a key to look
 * up -- see migration 0019.
 */
export async function getWatchAllFlights(env: Env): Promise<boolean> {
  const row = await env.DB.prepare(`SELECT watch_all_flights FROM app_settings WHERE id = 1`)
    .first<{ watch_all_flights: number }>();
  return row?.watch_all_flights === 1;
}

export async function setWatchAllFlights(env: Env, on: boolean): Promise<void> {
  await env.DB.prepare(`UPDATE app_settings SET watch_all_flights = ? WHERE id = 1`)
    .bind(on ? 1 : 0)
    .run();
}
