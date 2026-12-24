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

interface RawDeal {
  origin: string;
  destination: string;
  price: number;
  currency: string;
}

function toTickerDeal(deal: RawDeal): TickerDeal {
  return {
    originCity: cityForIata(deal.origin),
    destinationCity: cityForIata(deal.destination),
    priceLabel: formatMoney(Math.round(deal.price), deal.currency),
  };
}

/** The manually-seeded world's-busiest-routes set -- see src/jobs/showcaseSeed.ts. */
async function getSeededDeals(env: Env): Promise<RawDeal[]> {
  const { results } = await env.DB.prepare(
    `SELECT origin, destination, price, currency FROM showcase_deals ORDER BY popularity_rank ASC LIMIT ?`
  )
    .bind(MAX_SEEDED)
    .all<RawDeal>();
  return results;
}

/** Deals real watches actually found and emailed -- genuine history, zero extra SerpApi cost to show. */
async function getRealDeals(env: Env): Promise<RawDeal[]> {
  const { results } = await env.DB.prepare(
    `SELECT origin, destination, price FROM alerts_sent ORDER BY sent_at DESC LIMIT ?`
  )
    .bind(MAX_REAL)
    .all<{ origin: string; destination: string; price: number }>();
  return results.map((r) => ({ ...r, currency: REAL_ALERT_CURRENCY }));
}

/**
 * One entry per origin-destination pair, cheapest price kept. The same route
 * can legitimately appear several times in alerts_sent (a watch re-alerts
 * whenever the price drops again), which otherwise shows up in the ticker as
 * the same route three times at three different prices -- noise, not proof.
 * The lowest price is also the most compelling one to actually show.
 */
function dedupeByRoute(deals: RawDeal[]): RawDeal[] {
  const cheapestByRoute = new Map<string, RawDeal>();
  for (const deal of deals) {
    const key = `${deal.origin}-${deal.destination}`;
    const existing = cheapestByRoute.get(key);
    if (!existing || deal.price < existing.price) cheapestByRoute.set(key, deal);
  }
  return [...cheapestByRoute.values()];
}

/**
 * Combined feed for the homepage ticker: real alerts first (the actual proof
 * this app works), the seeded world's-busiest-routes set after (breadth, so
 * the reel doesn't run dry while real alert volume is still small). Deduped
 * by route so the same origin-destination pair never shows twice at two
 * different prices. Empty list means "don't render the ticker at all" -- the
 * caller's job, not this one's, since an empty marquee is worse than no marquee.
 */
export async function getTickerDeals(env: Env): Promise<TickerDeal[]> {
  const [real, seeded] = await Promise.all([getRealDeals(env), getSeededDeals(env)]);
  return dedupeByRoute([...real, ...seeded]).map(toTickerDeal);
}
