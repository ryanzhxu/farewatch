import { describe, it, expect } from "vitest";
import { searchAirports, cityForIata } from "./airportSearch";

describe("searchAirports", () => {
  it("puts an exact IATA code first", () => {
    const hits = searchAirports("YVR");
    expect(hits[0].iata).toBe("YVR");
    expect(hits[0].city).toBe("Vancouver");
  });

  it("finds an airport by city name, which is what a stranger will type", () => {
    // The whole reason this exists: nobody outside aviation types "YVR".
    const hits = searchAirports("vancouv");
    expect(hits.map((h) => h.iata)).toContain("YVR");
  });

  it("finds an airport by its name when the city does not match", () => {
    // "Pearson" is nowhere in the city field -- that row's city is Toronto.
    const hits = searchAirports("pearson");
    expect(hits[0].iata).toBe("YYZ");
  });

  it("matches accented city names typed without accents", () => {
    // Montréal, Zürich, São Paulo: a traveller types ASCII.
    expect(searchAirports("montreal").map((h) => h.iata)).toContain("YUL");
    expect(searchAirports("zurich").map((h) => h.iata)).toContain("ZRH");
  });

  it("prefers large airports over smaller ones on an equally good match", () => {
    // "london" matches Heathrow and Gatwick (both large), London City and
    // London, Ontario (both smaller). The big ones must come first or the
    // control feels broken to everyone outside Ontario.
    //
    // Note it does NOT guarantee Heathrow over Gatwick: OurAirports carries no
    // passenger-volume field, so equal-size matches tie-break alphabetically
    // and LGW leads LHR. Fixing that would need a traffic dataset.
    const order = searchAirports("london", 5).map((h) => h.iata);
    const large = ["LHR", "LGW"].map((c) => order.indexOf(c));
    const smaller = ["LCY", "YXU"].map((c) => order.indexOf(c));
    expect(large.every((i) => i >= 0)).toBe(true);
    expect(Math.max(...large)).toBeLessThan(Math.min(...smaller.filter((i) => i >= 0)));
  });

  it("is case insensitive", () => {
    expect(searchAirports("hkg")[0].iata).toBe("HKG");
  });

  it("honours the result limit", () => {
    expect(searchAirports("a", 5)).toHaveLength(5);
  });

  it("returns nothing for a blank query rather than the whole dataset", () => {
    // 4,134 rows down the wire on focus would be absurd.
    expect(searchAirports("")).toEqual([]);
    expect(searchAirports("   ")).toEqual([]);
  });

  it("returns nothing when there is genuinely no match", () => {
    expect(searchAirports("zzzzqqqq")).toEqual([]);
  });
});

describe("cityForIata", () => {
  it("resolves a code to the city a non-traveller would recognise", () => {
    expect(cityForIata("YYZ")).toBe("Toronto");
    expect(cityForIata("HKG")).toBe("Hong Kong");
  });

  it("accepts lowercase and surrounding whitespace", () => {
    expect(cityForIata(" yvr ")).toBe("Vancouver");
  });

  // An unknown code must not render as "undefined" or an empty gap in a
  // subject line -- the raw code is still readable, just less friendly.
  it("falls back to the code itself when it is not in the dataset", () => {
    expect(cityForIata("ZZZ")).toBe("ZZZ");
    expect(cityForIata("")).toBe("");
  });
});
