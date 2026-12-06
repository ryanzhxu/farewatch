import type { FlightOffer, PriceInsights, SearchParams, SerpApiSearchResult } from "../types";

const ENDPOINT = "https://serpapi.com/search.json";

export class SerpApiQuotaExhaustedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SerpApiQuotaExhaustedError";
  }
}

export async function searchSerpApi(params: SearchParams, apiKey: string): Promise<SerpApiSearchResult> {
  const url = new URL(ENDPOINT);
  url.searchParams.set("engine", "google_flights");
  url.searchParams.set("departure_id", params.origin);
  url.searchParams.set("arrival_id", params.destination);
  url.searchParams.set("outbound_date", params.dateOut);
  if (params.dateIn) {
    url.searchParams.set("return_date", params.dateIn);
    url.searchParams.set("type", "1");
  } else {
    url.searchParams.set("type", "2");
  }
  url.searchParams.set("currency", params.currency ?? "CAD");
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
    throw new Error(`SerpApi request failed: ${res.status} ${rawText}`);
  }

  const groups = [...(data.best_flights ?? []), ...(data.other_flights ?? [])];
  const offers: FlightOffer[] = groups.map((group: any) => {
    const legs = group.flights ?? [];
    return {
      source: "serpapi" as const,
      price: group.price,
      currency: params.currency ?? "CAD",
      flightNumbers: legs.map((f: any) => f.flight_number).filter(Boolean),
      departureTime: legs[0]?.departure_airport?.time,
      arrivalTime: legs[legs.length - 1]?.arrival_airport?.time,
      stops: Math.max(0, legs.length - 1),
      layovers: (group.layovers ?? []).map((l: any) => ({ code: l.id, minutes: l.duration })),
      totalMinutes: group.total_duration,
      departureToken: group.departure_token,
      raw: group,
    };
  });

  const pi = data.price_insights;
  const priceInsights: PriceInsights | undefined = pi
    ? {
        lowestPrice: pi.lowest_price,
        priceLevel: pi.price_level,
        typicalPriceRange:
          Array.isArray(pi.typical_price_range) && pi.typical_price_range.length === 2
            ? [pi.typical_price_range[0], pi.typical_price_range[1]]
            : undefined,
      }
    : undefined;

  return { offers, priceInsights };
}

// Round-trip searches only return outbound-leg options in the first call
// (confirmed via SerpApi's own docs) -- getting the actual return-leg flight
// (its real times, and the final resolved total price for that specific
// outbound+return pairing) requires this second call, passing back the
// departureToken from whichever outbound offer was chosen.
export async function searchSerpApiReturnLeg(
  params: SearchParams,
  departureToken: string,
  apiKey: string
): Promise<SerpApiSearchResult> {
  const url = new URL(ENDPOINT);
  url.searchParams.set("engine", "google_flights");
  url.searchParams.set("departure_id", params.origin);
  url.searchParams.set("arrival_id", params.destination);
  url.searchParams.set("outbound_date", params.dateOut);
  if (params.dateIn) url.searchParams.set("return_date", params.dateIn);
  url.searchParams.set("type", "1");
  url.searchParams.set("departure_token", departureToken);
  url.searchParams.set("currency", params.currency ?? "CAD");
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
    throw new Error(`SerpApi return-leg request failed: ${res.status} ${rawText}`);
  }

  const groups = [...(data.best_flights ?? []), ...(data.other_flights ?? [])];
  const offers: FlightOffer[] = groups.map((group: any) => {
    const legs = group.flights ?? [];
    return {
      source: "serpapi" as const,
      price: group.price,
      currency: params.currency ?? "CAD",
      flightNumbers: legs.map((f: any) => f.flight_number).filter(Boolean),
      departureTime: legs[0]?.departure_airport?.time,
      arrivalTime: legs[legs.length - 1]?.arrival_airport?.time,
      stops: Math.max(0, legs.length - 1),
      layovers: (group.layovers ?? []).map((l: any) => ({ code: l.id, minutes: l.duration })),
      totalMinutes: group.total_duration,
      raw: group,
    };
  });

  return { offers };
}
