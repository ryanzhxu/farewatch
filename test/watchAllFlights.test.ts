import { describe, it, expect, vi, afterEach } from "vitest";
import { createTestEnv, insertWatch, stubNetwork } from "./fakeD1";
import { getWatchAllFlights, setWatchAllFlights } from "../src/lib/settings";
import { runWatchOnce } from "../src/jobs/watchRunner";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("getWatchAllFlights / setWatchAllFlights", () => {
  it("defaults to off and round-trips a change", async () => {
    const { env } = createTestEnv();
    expect(await getWatchAllFlights(env as never)).toBe(false);

    await setWatchAllFlights(env as never, true);
    expect(await getWatchAllFlights(env as never)).toBe(true);

    await setWatchAllFlights(env as never, false);
    expect(await getWatchAllFlights(env as never)).toBe(false);
  });
});

describe("the global override in a watch run", () => {
  const flightsResponse = {
    best_flights: [
      {
        price: 444,
        flights: [
          {
            flight_number: "AC 123",
            departure_airport: { time: "2026-12-19 08:00" },
            arrival_airport: { time: "2026-12-19 16:00" },
          },
        ],
      },
    ],
  };

  it("sends a report for a watch with reportEverySearch off, once the global override is on", async () => {
    const { env, db } = createTestEnv();
    // 444 is well above the cap, so this is not a deal -- reportEverySearch
    // (off by default) would normally mean no email at all.
    const id = insertWatch(db, { max_price_cad: 100, report_every_search: 0 });
    const net = stubNetwork({ flights: () => flightsResponse });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchOnce(env as never, id);
    expect(net.emails).toHaveLength(0);

    await setWatchAllFlights(env as never, true);
    await runWatchOnce(env as never, id);
    expect(net.emails).toHaveLength(1);
  });
});
