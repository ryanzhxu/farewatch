import { describe, it, expect } from "vitest";
import { createTestEnv } from "./fakeD1";
import { getTickerDeals } from "../src/lib/showcaseDeals";
import { recordAlert } from "../src/lib/db";

// A watch re-alerts every time a route's price drops again, so the same
// origin-destination pair can show up several times in alerts_sent.
describe("the homepage ticker's deal feed", () => {
  it("shows a route only once, at its cheapest price, even if alerted several times", async () => {
    const { env } = createTestEnv();
    await recordAlert(env as never, "k1", "watch", "YVR", "YYZ", "2027-04-01", undefined, 489, "serpapi");
    await recordAlert(env as never, "k2", "watch", "YVR", "YYZ", "2027-04-02", undefined, 469, "serpapi");
    await recordAlert(env as never, "k3", "watch", "YVR", "YYZ", "2027-04-03", undefined, 385, "serpapi");

    const deals = await getTickerDeals(env as never);

    const yyzDeals = deals.filter((d) => d.destinationCity === "Toronto");
    expect(yyzDeals).toHaveLength(1);
    expect(yyzDeals[0].priceLabel).toMatch(/385/);
  });

  it("leaves genuinely different routes alone", async () => {
    const { env } = createTestEnv();
    await recordAlert(env as never, "k1", "watch", "YVR", "YYZ", "2027-04-01", undefined, 489, "serpapi");
    await recordAlert(env as never, "k2", "watch", "YVR", "YEG", "2027-04-01", undefined, 240, "serpapi");

    const deals = await getTickerDeals(env as never);

    expect(deals).toHaveLength(2);
  });
});
