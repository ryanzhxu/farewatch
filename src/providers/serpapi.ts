import type { Env } from "../env";
import type { FlightOffer, SearchParams } from "../types";

const ENDPOINT = "https://serpapi.com/search.json";

export async function searchSerpApi(params: SearchParams, env: Env): Promise<FlightOffer[]> {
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
  url.searchParams.set("api_key", env.SERPAPI_KEY);

  const res = await fetch(url.toString());
  if (!res.ok) {
    throw new Error(`SerpApi request failed: ${res.status} ${await res.text()}`);
  }
  const data = (await res.json()) as any;

  const groups = [...(data.best_flights ?? []), ...(data.other_flights ?? [])];
  return groups.map((group: any) => {
    const legs = group.flights ?? [];
    return {
      source: "serpapi" as const,
      price: group.price,
      currency: params.currency ?? "CAD",
      flightNumbers: legs.map((f: any) => f.flight_number).filter(Boolean),
      departureTime: legs[0]?.departure_airport?.time,
      arrivalTime: legs[legs.length - 1]?.arrival_airport?.time,
      stops: Math.max(0, legs.length - 1),
      raw: group,
    };
  });
}
