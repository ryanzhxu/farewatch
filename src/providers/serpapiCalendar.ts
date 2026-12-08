import { SerpApiQuotaExhaustedError } from "./serpapi";
import { MAX_CALENDAR_RANGE_DAYS, type CalendarPricePoint, type CalendarQuery } from "../jobs/calendarPlan";

const ENDPOINT = "https://serpapi.com/search.json";

function rangeDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/**
 * One call to SerpApi's google_flights_calendar engine: every departure date in
 * `rangeStart..rangeEnd` priced at a fixed trip length, for one search.
 *
 * Measured against the live engine on 2026-12-03, on the Free Plan:
 * 180 days returns 180 priced points and bills 1. A range of 210 or 270 days
 * returns nothing and *still bills 1*, regardless of start date, so an
 * over-wide range is a paid no-op and is rejected here before fetch.
 * Comma-separated departure_id/arrival_id also return nothing and still bill,
 * so one call means exactly one route -- unlike the google_flights engine,
 * which does accept lists.
 *
 * Deliberately returns only prices: the engine supplies no itinerary and no
 * price_insights, so a hit still needs a stage-two searchSerpApi call to get
 * times and Google's own price level.
 */
export async function searchSerpApiCalendar(query: CalendarQuery, apiKey: string): Promise<CalendarPricePoint[]> {
  const days = rangeDays(query.rangeStart, query.rangeEnd);
  if (days > MAX_CALENDAR_RANGE_DAYS) {
    throw new Error(
      `calendar range ${query.rangeStart}..${query.rangeEnd} spans ${days} days, over the ${MAX_CALENDAR_RANGE_DAYS}-day limit`
    );
  }

  const url = new URL(ENDPOINT);
  url.searchParams.set("engine", "google_flights_calendar");
  url.searchParams.set("departure_id", query.origin);
  url.searchParams.set("arrival_id", query.destination);
  url.searchParams.set("date_range_start", query.rangeStart);
  url.searchParams.set("date_range_end", query.rangeEnd);
  // Verified against the live engine 2026-12-07: type=2 with no
  // round_trip_days returns one priced point per departure date, each
  // carrying outbound_date and price but no return_date.
  if (query.tripLengthDays === null) {
    url.searchParams.set("type", "2");
  } else {
    url.searchParams.set("round_trip_days", String(query.tripLengthDays));
    url.searchParams.set("type", "1");
  }
  url.searchParams.set("currency", query.currency ?? "CAD");
  url.searchParams.set("hl", "en");
  url.searchParams.set("api_key", apiKey);

  const res = await fetch(url.toString());
  const rawText = await res.text();
  let data: any = null;
  try {
    data = JSON.parse(rawText);
  } catch {
    // leave data null; handled below
  }

  if (!res.ok) {
    if (res.status === 429 && typeof data?.error === "string" && /out of searches/i.test(data.error)) {
      throw new SerpApiQuotaExhaustedError(data.error);
    }
    throw new Error(`SerpApi calendar request failed: ${res.status} ${rawText}`);
  }

  // A 200 carrying only `error` is how the engine reports "no results for this
  // query". It has already cost a search, but it must not abort the tick.
  const prices = data?.prices;
  if (!Array.isArray(prices)) return [];

  return prices.map((p: any) => ({
    outboundDate: p.outbound_date,
    returnDate: p.return_date ?? null,
    price: p.price,
    lowPrice: p.low_price === true,
  }));
}
