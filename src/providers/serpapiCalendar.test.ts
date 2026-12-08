import { describe, it, expect, vi, afterEach } from "vitest";
import { searchSerpApiCalendar } from "./serpapiCalendar";
import { SerpApiQuotaExhaustedError } from "./serpapi";

// The exact response shape observed from a real call on 2026-12-03
// (YVR->HKG, round_trip_days=14, CAD) -- recorded rather than invented so the
// parser is proven against what the engine actually sends.
const LIVE_RESPONSE = {
  search_metadata: { status: "Success", total_time_taken: 0.82 },
  search_parameters: { engine: "google_flights_calendar" },
  prices: [
    { outbound_date: "2027-03-01", return_date: "2027-03-15", price: 1189, low_price: true },
    { outbound_date: "2027-03-02", return_date: "2027-03-16", price: 1189, low_price: true },
    { outbound_date: "2027-03-05", return_date: "2027-03-19", price: 1334 },
  ],
};

const query = {
  origin: "YVR",
  destination: "HKG",
  rangeStart: "2027-03-01",
  rangeEnd: "2027-03-21",
  tripLengthDays: 14,
};

function stubFetch(body: unknown, init: { status?: number } = {}) {
  const mock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: init.status ?? 200 }));
  vi.stubGlobal("fetch", mock);
  return mock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("searchSerpApiCalendar", () => {
  it("requests the calendar engine with the trip length and date range", async () => {
    const mock = stubFetch(LIVE_RESPONSE);

    await searchSerpApiCalendar(query, "KEY123");

    const url = new URL(mock.mock.calls[0][0] as string);
    expect(url.searchParams.get("engine")).toBe("google_flights_calendar");
    expect(url.searchParams.get("departure_id")).toBe("YVR");
    expect(url.searchParams.get("arrival_id")).toBe("HKG");
    expect(url.searchParams.get("date_range_start")).toBe("2027-03-01");
    expect(url.searchParams.get("date_range_end")).toBe("2027-03-21");
    expect(url.searchParams.get("round_trip_days")).toBe("14");
    expect(url.searchParams.get("currency")).toBe("CAD");
    expect(url.searchParams.get("api_key")).toBe("KEY123");
  });

  it("parses the live response into priced date pairs", async () => {
    stubFetch(LIVE_RESPONSE);

    const points = await searchSerpApiCalendar(query, "KEY123");

    expect(points).toEqual([
      { outboundDate: "2027-03-01", returnDate: "2027-03-15", price: 1189, lowPrice: true },
      { outboundDate: "2027-03-02", returnDate: "2027-03-16", price: 1189, lowPrice: true },
      { outboundDate: "2027-03-05", returnDate: "2027-03-19", price: 1334, lowPrice: false },
    ]);
  });

  it("returns no points when the engine reports no results, rather than throwing", async () => {
    // Observed for an over-wide range and for comma-separated airport ids: a
    // 200 response carrying only an error string. It still costs a search, but
    // it must not abort the tick.
    stubFetch({ error: "Google Flights Calendar hasn't returned any results for this query." });

    await expect(searchSerpApiCalendar(query, "KEY123")).resolves.toEqual([]);
  });

  it("throws SerpApiQuotaExhaustedError when the account is out of searches", async () => {
    // Must be the same error type searchSerpApi throws, so searchWithRetry's
    // existing least-used-account fallback applies to calendar calls too.
    stubFetch({ error: "Your account is out of searches." }, { status: 429 });

    await expect(searchSerpApiCalendar(query, "KEY123")).rejects.toBeInstanceOf(SerpApiQuotaExhaustedError);
  });

  it("refuses a range wider than the measured 180-day wall without spending a call", async () => {
    // 210 and 270 days both returned nothing and still billed. Catching it
    // before fetch turns a paid no-op into a free programming error.
    const mock = stubFetch(LIVE_RESPONSE);

    await expect(
      searchSerpApiCalendar({ ...query, rangeStart: "2027-01-01", rangeEnd: "2027-12-31" }, "KEY123")
    ).rejects.toThrow(/180/);
    expect(mock).not.toHaveBeenCalled();
  });
});

// Verified against the live engine 2026-12-07: type=2 with no round_trip_days
// returns one priced point per departure date. Nothing else asserts the URL,
// so swapping type back to 1 was previously invisible.
describe("one-way calendar queries", () => {
  function captureUrl(): { url: () => string } {
    let seen = "";
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      seen = String(u);
      return new Response(JSON.stringify({ prices: [] }), { status: 200 });
    }));
    return { url: () => seen };
  }

  it("asks for a one-way and sends no trip length", async () => {
    const cap = captureUrl();
    await searchSerpApiCalendar(
      { origin: "YVR", destination: "YYZ", rangeStart: "2027-05-01", rangeEnd: "2027-05-30", tripLengthDays: null },
      "key"
    );
    const u = new URL(cap.url());

    expect(u.searchParams.get("type")).toBe("2");
    expect(u.searchParams.has("round_trip_days")).toBe(false);
  });

  it("still asks for a round trip when a length is given", async () => {
    const cap = captureUrl();
    await searchSerpApiCalendar(
      { origin: "YVR", destination: "YYZ", rangeStart: "2027-05-01", rangeEnd: "2027-05-30", tripLengthDays: 7 },
      "key"
    );
    const u = new URL(cap.url());

    expect(u.searchParams.get("type")).toBe("1");
    expect(u.searchParams.get("round_trip_days")).toBe("7");
  });
});

// Currency support is a pass-through: SerpApi quotes in whatever it is asked
// for, which is why there is no conversion anywhere in this app.
describe("currency", () => {
  it("asks for the one the watch chose", async () => {
    const mock = stubFetch(LIVE_RESPONSE);

    await searchSerpApiCalendar({ ...query, currency: "EUR" }, "KEY123");

    expect(String(mock.mock.calls[0][0])).toContain("currency=EUR");
  });

  it("falls back to dollars when none was stated", async () => {
    const mock = stubFetch(LIVE_RESPONSE);

    await searchSerpApiCalendar(query, "KEY123");

    expect(String(mock.mock.calls[0][0])).toContain("currency=CAD");
  });

  it("passes the code through verbatim rather than mapping it", async () => {
    const mock = stubFetch(LIVE_RESPONSE);

    await searchSerpApiCalendar({ ...query, currency: "HKD" }, "KEY123");

    expect(String(mock.mock.calls[0][0])).toContain("currency=HKD");
  });
});
