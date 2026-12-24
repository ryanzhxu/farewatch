/**
 * The world's busiest routes, for the homepage's "deals we've found" ticker.
 *
 * Source: OAG's "Busiest Routes of 2026" full-year seat-capacity report
 * (ranks 1-10, domestic) and OAG's December 2026 busiest-cross-border-routes
 * snapshot (ranks 11-20, international) -- real seat counts, not a curated
 * "aspirational" list. Ryan's call: this is what the world actually flies
 * most, even where that's a short regional hop rather than a bucket-list
 * route. Re-verify before reusing past about six months old.
 */
export interface ShowcaseRoute {
  rank: number;
  origin: string;
  destination: string;
}

export const SHOWCASE_ROUTES: ShowcaseRoute[] = [
  // Domestic, OAG full-year 2026 (seats/year)
  { rank: 1, origin: "CJU", destination: "GMP" }, // Jeju -> Seoul Gimpo, 13.4m
  { rank: 2, origin: "CTS", destination: "HND" }, // Sapporo -> Tokyo Haneda, 12.6m
  { rank: 3, origin: "FUK", destination: "HND" }, // Fukuoka -> Tokyo Haneda, 11.6m
  { rank: 4, origin: "HAN", destination: "SGN" }, // Hanoi -> Ho Chi Minh City, 11.6m
  { rank: 5, origin: "JED", destination: "RUH" }, // Jeddah -> Riyadh, 9.6m
  { rank: 6, origin: "MEL", destination: "SYD" }, // Melbourne -> Sydney, 8.7m
  { rank: 7, origin: "BOM", destination: "DEL" }, // Mumbai -> Delhi, 8.3m
  { rank: 8, origin: "HND", destination: "OKA" }, // Tokyo Haneda -> Okinawa Naha, 8.0m
  { rank: 9, origin: "PEK", destination: "SHA" }, // Beijing -> Shanghai Hongqiao, 7.5m
  { rank: 10, origin: "SHA", destination: "SZX" }, // Shanghai Hongqiao -> Shenzhen, 7.4m
  // Cross-border/international, OAG December 2026 snapshot (seats/month)
  { rank: 11, origin: "HKG", destination: "TPE" }, // Hong Kong -> Taipei
  { rank: 12, origin: "ICN", destination: "NRT" }, // Seoul Incheon -> Tokyo Narita
  { rank: 13, origin: "ICN", destination: "KIX" }, // Seoul Incheon -> Osaka Kansai
  { rank: 14, origin: "CAI", destination: "JED" }, // Cairo -> Jeddah
  { rank: 15, origin: "KUL", destination: "SIN" }, // Kuala Lumpur -> Singapore
  { rank: 16, origin: "BKK", destination: "HKG" }, // Bangkok -> Hong Kong
  { rank: 17, origin: "CGK", destination: "SIN" }, // Jakarta -> Singapore
  { rank: 18, origin: "HKG", destination: "MNL" }, // Hong Kong -> Manila
  { rank: 19, origin: "NRT", destination: "TPE" }, // Tokyo Narita -> Taipei
  { rank: 20, origin: "CGK", destination: "KUL" }, // Jakarta -> Kuala Lumpur
];
