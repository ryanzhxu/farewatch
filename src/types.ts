export interface FlightOffer {
  source: "serpapi" | "ignav";
  price: number;
  currency: string;
  flightNumbers: string[];
  // departureTime/arrivalTime describe whichever leg this particular SerpApi
  // response represents: outbound-leg times for a plain searchSerpApi() call,
  // or return-leg times for a searchSerpApiReturnLeg() follow-up call (see
  // providers/serpapi.ts). Needed for the "land Saturday without a Friday
  // hotel night" rule among other things. Only SerpApi's schema is confirmed
  // to carry these; Ignav's does not expose per-leg times (see
  // providers/ignav.ts), so Ignav offers always leave these undefined.
  departureTime?: string;
  arrivalTime?: string;
  stops?: number;
  // One entry per connection, in order. VERIFIED against a real capture
  // (test/fixtures/serpapi-google-flights.json): SerpApi omits the `layovers`
  // key entirely on a nonstop rather than sending an empty array, and
  // layovers.length always equals stops. Normalised to [] here so callers
  // never have to know that.
  layovers?: { code: string; minutes: number }[];
  // Whole-itinerary elapsed time in minutes. Stop COUNT alone is not enough:
  // the capture has a 4h35 nonstop and a 12h30 one-stop on the same route and
  // day. We cannot compute this ourselves -- leg times are local clock times
  // and airportData carries no timezone.
  totalMinutes?: number;
  // Lets a round-trip outbound offer be resolved into its return-leg options
  // via a second SerpApi call (searchSerpApiReturnLeg) -- see docs there.
  departureToken?: string;
  raw?: unknown;
}

export interface SearchParams {
  origin: string;
  destination: string;
  dateOut: string;
  dateIn?: string;
  currency?: string;
}

// Google's own low/typical/high verdict for a route+date, computed from its
// multi-month price history -- a mature baseline from day one, unlike our own
// rolling median which needs weeks of our own price_checks to mean anything.
export interface PriceInsights {
  lowestPrice?: number;
  priceLevel?: string;
  typicalPriceRange?: [number, number];
}

export interface SerpApiSearchResult {
  offers: FlightOffer[];
  priceInsights?: PriceInsights;
}
