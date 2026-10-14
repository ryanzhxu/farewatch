import type { Env } from "../env";
import type { FlightOffer, SearchParams } from "../types";

const BASE_URL = "https://ignav.com/api/fares";

interface IgnavSegment {
  marketing_carrier_code: string | null;
  flight_number: string | null;
}

interface IgnavLeg {
  segments: IgnavSegment[];
}

interface IgnavItinerary {
  price: { amount: number; currency: string };
  outbound: IgnavLeg;
  inbound?: IgnavLeg;
}

function flightNumbersOf(leg: IgnavLeg | undefined): string[] {
  if (!leg) return [];
  return leg.segments
    .map((s) => (s.marketing_carrier_code && s.flight_number ? `${s.marketing_carrier_code}${s.flight_number}` : null))
    .filter((v): v is string => v !== null);
}

export async function searchIgnav(params: SearchParams, env: Env): Promise<FlightOffer[]> {
  const path = params.dateIn ? "round-trip" : "one-way";
  const body: Record<string, string> = {
    origin: params.origin,
    destination: params.destination,
    departure_date: params.dateOut,
  };
  if (params.dateIn) body.return_date = params.dateIn;

  const res = await fetch(`${BASE_URL}/${path}`, {
    method: "POST",
    headers: {
      "X-Api-Key": env.IGNAV_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`Ignav request failed: ${res.status} ${await res.text()}`);
  }
  const data = (await res.json()) as { itineraries?: IgnavItinerary[] };

  return (data.itineraries ?? []).map((it) => ({
    source: "ignav" as const,
    price: it.price.amount,
    currency: it.price.currency,
    flightNumbers: [...flightNumbersOf(it.outbound), ...flightNumbersOf(it.inbound)],
    raw: it,
  }));
}
