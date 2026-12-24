import type { Env } from "../env";
import { reserveSerpApiCall, searchWithRetry } from "../lib/quota";
import { SHOWCASE_ROUTES } from "../lib/showcaseRoutes";

/** Generic near-future window -- there's no real traveller behind this search, so any reasonable date works. */
const DEPART_IN_DAYS = 45;
const TRIP_LENGTH_DAYS = 7;

/**
 * One USD price per route in USD, regardless of what a real watch for that
 * route would use -- this is a global showcase, not anyone's actual trip, so
 * there's no "their" currency to match. USD reads as the most broadly
 * recognisable choice across the whole list.
 */
const SHOWCASE_CURRENCY = "USD";

function isoDaysFromNow(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Manual-only seed for the homepage ticker (see src/jobs/showcaseSeed.ts
 * callers -- never wired to the cron, same reasoning as cxWatch/hkgWatch:
 * every call here spends from the same shared SerpApi budget a real watch
 * would otherwise use). Run via /run/showcase-seed whenever Ryan wants the
 * numbers refreshed; the homepage just reads whatever is in `showcase_deals`
 * until the next manual run.
 *
 * Stops early if the day's budget is already exhausted rather than failing --
 * whatever routes got seeded before that point are still good to show.
 */
export async function runShowcaseSeed(env: Env): Promise<{ seeded: number; skipped: number }> {
  const dateOut = isoDaysFromNow(DEPART_IN_DAYS);
  const dateIn = isoDaysFromNow(DEPART_IN_DAYS + TRIP_LENGTH_DAYS);
  const foundAt = new Date().toISOString();

  let seeded = 0;
  let skipped = 0;

  for (const route of SHOWCASE_ROUTES) {
    const reservation = await reserveSerpApiCall(env);
    if (!reservation) {
      skipped += SHOWCASE_ROUTES.length - seeded - skipped;
      break;
    }

    const { offers } = await searchWithRetry(
      env,
      { origin: route.origin, destination: route.destination, dateOut, dateIn, currency: SHOWCASE_CURRENCY },
      reservation,
      `showcase:${route.origin}-${route.destination}`
    );

    // SerpApi sometimes returns a group with no resolved price at all (seen
    // live on 2026-12-15: a D1 bind on `undefined` crashed this job). Filtering
    // first means an unpriced offer can never win the reduce below just by
    // being first in the array -- `undefined < n` is always false, so a plain
    // reduce would otherwise keep it.
    const priced = offers.filter((o) => Number.isFinite(o.price));
    if (!priced.length) {
      skipped++;
      continue;
    }

    const cheapest = priced.reduce((a, b) => (a.price < b.price ? a : b));
    await env.DB.prepare(`DELETE FROM showcase_deals WHERE popularity_rank = ?`).bind(route.rank).run();
    await env.DB.prepare(
      `INSERT INTO showcase_deals (origin, destination, date_out, date_in, price, currency, popularity_rank, found_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(route.origin, route.destination, dateOut, dateIn, cheapest.price, cheapest.currency, route.rank, foundAt)
      .run();
    seeded++;
  }

  return { seeded, skipped };
}
