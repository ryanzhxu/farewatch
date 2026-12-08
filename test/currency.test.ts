import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createTestEnv, stubNetwork, type TestDb } from "./fakeD1";
import worker from "../src/index";
import { pendingRequests, approveRequest } from "../src/lib/requests";
import { SUPPORTED_CURRENCIES, isSupportedCurrency, formatMoney } from "../src/lib/currency";
import { logPriceCheck, getRollingMedian } from "../src/lib/db";

let env: never;
let db: TestDb;

beforeEach(() => {
  const made = createTestEnv();
  env = made.env as never;
  db = made.db;
});
afterEach(() => vi.unstubAllGlobals());

describe("the currency list", () => {
  it("is the one the form offers and the one the API accepts", () => {
    expect(isSupportedCurrency("CAD")).toBe(true);
    expect(isSupportedCurrency("cad")).toBe(true);
    expect(isSupportedCurrency("BTC")).toBe(false);
    expect(isSupportedCurrency("")).toBe(false);
    // A visitor cannot pick anything the search provider is not asked for.
    for (const c of SUPPORTED_CURRENCIES) expect(isSupportedCurrency(c.code)).toBe(true);
  });

  it("writes an amount the way the currency does", () => {
    expect(formatMoney(900, "CAD")).toBe("$900 CAD");
    expect(formatMoney(640, "EUR")).toBe("€640 EUR");
    expect(formatMoney(560, "GBP")).toBe("£560 GBP");
  });

  // Anything unknown must still print something a person can read rather
  // than "undefined900".
  it("falls back to the code alone", () => {
    expect(formatMoney(900, "XYZ")).toBe("900 XYZ");
  });
});

// The whole reason currency support is not just a dropdown: the median is
// what decides "cheaper than usual", and mixing units in it would corrupt
// that silently -- 640 EUR would read as cheaper than 900 CAD and it is not.
describe("the rolling median", () => {
  const record = async (price: number, currency: string) =>
    logPriceCheck(env, "watch", "YVR", "YYZ", "2027-03-01", "2027-03-15",
      { source: "serpapi", price, currency, flightNumbers: [] }, false);

  it("counts only prices in the currency it was asked about", async () => {
    await record(900, "CAD");
    await record(910, "CAD");
    await record(1, "EUR");
    await record(2, "EUR");

    expect(await getRollingMedian(env, "YVR", "YYZ", "CAD")).toBe(905);
    expect(await getRollingMedian(env, "YVR", "YYZ", "EUR")).toBe(1.5);
  });

  it("is nothing at all for a currency with no history", async () => {
    await record(900, "CAD");
    expect(await getRollingMedian(env, "YVR", "YYZ", "JPY")).toBeNull();
  });

  it("still ignores prices older than the window", async () => {
    await record(900, "CAD");
    db.sqlite.prepare("UPDATE price_checks SET checked_at = '2020-01-01T00:00:00.000Z'").run();
    expect(await getRollingMedian(env, "YVR", "YYZ", "CAD")).toBeNull();
  });
});

// Design C-A, chosen 2026-12-07: the currency sits inside the price field as
// its unit. Nothing is converted anywhere -- SerpApi is simply asked for it.
describe("a visitor choosing a currency", () => {
  const body = (over: Record<string, unknown> = {}) => JSON.stringify({
    email: "p@example.com", origin: "YVR", destinations: ["CDG"],
    departStart: "2027-05-01", departEnd: "2027-05-31",
    returnStart: "2027-05-08", returnEnd: "2027-06-09",
    maxPriceCad: 640, tripLengthMin: 5, tripLengthMax: 9, ...over,
  });
  const post = (b: string, ip = "198.51.100.80") =>
    worker.fetch(new Request("https://farewatch.ryanxu.dev/api/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
      body: b,
    }), env as never);

  it("is offered the choice on the form, inside the amount field", async () => {
    const html = await (await worker.fetch(
      new Request("https://farewatch.ryanxu.dev/"), env as never)).text();

    expect(html).toContain('id="currency"');
    expect(html).toContain("EUR");
    // C-A, not C-B: no separate labelled field competing with the amount.
    expect(html).not.toMatch(/<label[^>]*>\s*Currency/);
  });

  it("carries the choice onto the approved watch", async () => {
    vi.stubGlobal("fetch", vi.fn(stubNetwork({}).fetchImpl));
    await post(body({ currency: "EUR" }));
    const [queued] = await pendingRequests(env);
    await approveRequest(env, queued.id);

    const row = db.sqlite.prepare("SELECT currency FROM watches").get() as { currency: string };
    expect(row.currency).toBe("EUR");
  });

  // Nothing a stranger posts should reach the provider unchecked, and a
  // currency we never offered would come back priced in something else.
  it("refuses one we do not offer", async () => {
    vi.stubGlobal("fetch", vi.fn(stubNetwork({}).fetchImpl));
    const res = await post(body({ currency: "BTC" }));
    expect(res.status).toBe(400);
  });

  it("still works for someone who says nothing about currency", async () => {
    vi.stubGlobal("fetch", vi.fn(stubNetwork({}).fetchImpl));
    expect((await post(body())).status).toBe(200);
    const [queued] = await pendingRequests(env);
    expect(queued.currency).toBe("CAD");
  });
});
