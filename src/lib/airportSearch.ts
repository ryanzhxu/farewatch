import { AIRPORTS, type Airport } from "./airportData";

/**
 * Normalises for comparison: lowercase, and strip diacritics so a traveller
 * typing "montreal" or "zurich" finds Montréal and Zürich. Without this the
 * accented cities are unreachable from an ASCII keyboard, which is most of them.
 */
function fold(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

interface Indexed extends Airport {
  fIata: string;
  fName: string;
  fCity: string;
}

// Folded once at module load rather than per keystroke: 4,134 rows x 3 fields
// is wasteful to redo on every request, and a Worker isolate serves many.
const INDEX: Indexed[] = AIRPORTS.map((a) => ({
  ...a,
  fIata: fold(a.iata),
  fName: fold(a.name),
  fCity: fold(a.city),
}));

const CITY_BY_IATA = new Map(AIRPORTS.map((a) => [a.iata, a.city]));

/**
 * The city an IATA code serves, for anywhere a human reads the route rather
 * than books it -- email subjects above all. "Toronto" is what a friend
 * recognises; "YYZ" is what an airline's booking system does.
 *
 * Falls back to the code so an airport outside the dataset degrades to
 * something still readable instead of a hole in the sentence.
 */
export function cityForIata(code: string): string {
  const key = code.trim().toUpperCase();
  return CITY_BY_IATA.get(key) ?? key;
}

function score(a: Indexed, q: string): number {
  if (a.fIata === q) return 100;
  if (a.fIata.startsWith(q)) return 90;
  if (a.fCity === q) return 85;
  if (a.fCity.startsWith(q)) return 80;
  if (a.fName.startsWith(q)) return 60;
  if (a.fCity.includes(q)) return 50;
  if (a.fName.includes(q)) return 40;
  return 0;
}

/**
 * Ranked airport lookup for the "Flying from" / "Flying to" pickers.
 *
 * A blank query returns nothing on purpose — sending 4,134 rows down the wire
 * when the field merely receives focus would be absurd, and an empty dropdown
 * is the correct state before anyone has typed.
 */
export function searchAirports(query: string, limit = 8): Airport[] {
  const q = fold(query.trim());
  if (!q) return [];

  const scored: { a: Indexed; s: number }[] = [];
  for (const a of INDEX) {
    const s = score(a, q);
    if (s > 0) scored.push({ a, s });
  }

  // Score first, then airport size: "london" must surface Heathrow before
  // London, Ontario, or the control feels broken to everyone outside Ontario.
  scored.sort((x, y) => y.s - x.s || x.a.rank - y.a.rank);

  return scored.slice(0, limit).map(({ a }) => ({
    iata: a.iata,
    name: a.name,
    city: a.city,
    country: a.country,
    rank: a.rank,
  }));
}
