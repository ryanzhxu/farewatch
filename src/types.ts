export interface FlightOffer {
  source: "serpapi" | "ignav";
  price: number;
  currency: string;
  flightNumbers: string[];
  departureTime?: string;
  // Outbound-leg arrival at the final destination, and outbound stop count -- needed for
  // the "land Saturday without a Friday hotel night" rule. Only SerpApi's schema is
  // confirmed to carry these; Ignav's does not expose per-leg times (see providers/ignav.ts),
  // so Ignav offers always leave these undefined.
  arrivalTime?: string;
  stops?: number;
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
