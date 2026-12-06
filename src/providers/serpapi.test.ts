import { describe, it, expect, vi, afterEach } from "vitest";
import { searchSerpApi } from "./serpapi";
import fixture from "../../test/fixtures/serpapi-google-flights.json";

// Asserted against a REAL captured response (YVR->YYZ, 2026-12-06), not a
// hand-written shape. The three facts that drive the parsing, all verified
// against that capture:
//   1. stops === layovers.length for every group
//   2. `layovers` is ABSENT on nonstop groups -- not an empty array
//   3. `total_duration` is present on every group, in minutes
const params = { origin: "YVR", destination: "YYZ", dateOut: "2027-01-14", dateIn: "2027-01-24" };

function stubFetch(body: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })));
}

afterEach(() => vi.unstubAllGlobals());

describe("searchSerpApi itinerary shape", () => {
  it("reports a nonstop as zero stops with no layovers", async () => {
    stubFetch(fixture);
    const { offers } = await searchSerpApi(params as never, "key");

    expect(offers[0].stops).toBe(0);
    expect(offers[0].layovers).toEqual([]);
  });

  it("names the layover airport and its duration on a connecting itinerary", async () => {
    stubFetch(fixture);
    const { offers } = await searchSerpApi(params as never, "key");

    const connecting = offers.filter((o) => (o.stops ?? 0) > 0);
    expect(connecting.length).toBeGreaterThan(0);
    expect(connecting[0].layovers).toEqual([{ code: "YXE", minutes: 415 }]);
  });

  it("carries total_duration so a long connection can be told from a short one", async () => {
    stubFetch(fixture);
    const { offers } = await searchSerpApi(params as never, "key");

    // The capture's point: a 4h35 nonstop and a 12h30 one-stop, same route,
    // same day. Stop COUNT alone cannot tell those apart.
    expect(offers[0].totalMinutes).toBe(275);
    expect(offers.find((o) => (o.stops ?? 0) > 0)?.totalMinutes).toBe(750);
  });

  it("keeps stops and layovers consistent for every offer", async () => {
    stubFetch(fixture);
    const { offers } = await searchSerpApi(params as never, "key");

    for (const o of offers) expect(o.layovers?.length).toBe(o.stops);
  });

  // The absent-vs-empty distinction is the one that would crash in production:
  // `g.layovers.length` on a nonstop throws, and every nonstop would take the
  // whole sweep down.
  it("does not throw when a group omits the layovers key entirely", async () => {
    stubFetch({ best_flights: [{ price: 300, total_duration: 275, flights: [{ flight_number: "AC 1", departure_airport: { id: "YVR", time: "2027-01-14 08:00" }, arrival_airport: { id: "YYZ", time: "2027-01-14 15:35" } }] }] });
    const { offers } = await searchSerpApi(params as never, "key");

    expect(offers[0].stops).toBe(0);
    expect(offers[0].layovers).toEqual([]);
  });
});
