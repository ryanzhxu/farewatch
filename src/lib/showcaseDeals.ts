import type { Env } from "../env";
import { cityForIata } from "./airportSearch";
import { formatMoney } from "./currency";

export interface TickerDeal {
  originCity: string;
  destinationCity: string;
  priceLabel: string;
}

const MAX_SEEDED = 20;
const MAX_REAL = 15;

/**
 * alerts_sent predates multi-currency support (2026-12-07) and never gained
 * a currency column -- every row in it was actually searched in CAD, since
 * that was the only currency that existed at the time. Labelling them CAD
 * here is therefore correct for history so far, not a guess; it will quietly
 * go wrong only if a non-CAD watch's alert gets logged without the column
 * being added, which is a gap in the alert pipeline itself, not this reader.
 */
const REAL_ALERT_CURRENCY = "CAD";

function toTickerDeal(origin: string, destination: string, price: number, currency: string): TickerDeal {
  return {
    originCity: cityForIata(origin),
    destinationCity: cityForIata(destination),
    priceLabel: formatMoney(Math.round(price), currency),
  };
}

/** The manually-seeded world's-busiest-routes set -- see src/jobs/showcaseSeed.ts. */
async function getSeededDeals(env: Env): Promise<TickerDeal[]> {
  const { results } = await env.DB.prepare(
    `SELECT origin, destination, price, currency FROM showcase_deals ORDER BY popularity_rank ASC LIMIT ?`
  )
    .bind(MAX_SEEDED)
    .all<{ origin: string; destination: string; price: number; currency: string }>();
  return results.map((r) => toTickerDeal(r.origin, r.destination, r.price, r.currency));
}

/** Deals real watches actually found and emailed -- genuine history, zero extra SerpApi cost to show. */
async function getRealDeals(env: Env): Promise<TickerDeal[]> {
  const { results } = await env.DB.prepare(
    `SELECT origin, destination, price FROM alerts_sent ORDER BY sent_at DESC LIMIT ?`
  )
    .bind(MAX_REAL)
    .all<{ origin: string; destination: string; price: number }>();
  return results.map((r) => toTickerDeal(r.origin, r.destination, r.price, REAL_ALERT_CURRENCY));
}

/**
 * Combined feed for the homepage ticker: real alerts first (the actual proof
 * this app works), the seeded world's-busiest-routes set after (breadth, so
 * the reel doesn't run dry while real alert volume is still small). Empty
 * list means "don't render the ticker at all" -- the caller's job, not this
 * one's, since an empty marquee is worse than no marquee.
 */
export async function getTickerDeals(env: Env): Promise<TickerDeal[]> {
  const [real, seeded] = await Promise.all([getRealDeals(env), getSeededDeals(env)]);
  return [...real, ...seeded];
}
