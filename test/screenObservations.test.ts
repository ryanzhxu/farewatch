import { describe, it, expect, beforeEach } from "vitest";
import { createTestEnv, type TestDb } from "./fakeD1";
import { logScreenObservation, getRollingMedian, logPriceCheck, SCREEN_JOB_TYPE } from "../src/lib/db";

let env: never;
let db: TestDb;

beforeEach(() => {
  const made = createTestEnv();
  env = made.env as never;
  db = made.db;
});

/**
 * A calendar screen prices a whole window for one call, and only a date
 * promising enough to confirm was ever written down. So a watch whose cap is
 * far from the market spends a call every sweep and records nothing: on
 * 2026-12-12 the most recent YVR-HKG price in the database was two months
 * old, while the watch had been screening that route daily.
 *
 * Written under its own job_type rather than a new table. The rolling median
 * must not see these -- a screen reports the cheapest date in a window, and
 * mixing that into a median of specific date pairs would quietly redefine
 * "the usual price" as "the best price", making every deal look ordinary.
 */
describe("what the screen saw", () => {
  it("records the cheapest price in the window", async () => {
    await logScreenObservation(env, "YVR", "PEK", "2027-01-04", "2027-01-18", 1189, "CAD");

    const row = db.sqlite.prepare(
      "SELECT job_type, origin, destination, price, date_out FROM price_checks"
    ).get() as Record<string, unknown>;
    expect(row.job_type).toBe(SCREEN_JOB_TYPE);
    expect(row.price).toBe(1189);
    expect(row.date_out).toBe("2027-01-04");
  });

  it("stays out of the rolling median", async () => {
    await logPriceCheck(env, "watch", "YVR", "PEK", "2027-01-04", "2027-01-18",
      { source: "serpapi", price: 900, currency: "CAD", flightNumbers: [] }, false);
    await logScreenObservation(env, "YVR", "PEK", "2027-01-04", "2027-01-18", 100, "CAD");
    await logScreenObservation(env, "YVR", "PEK", "2027-01-05", "2027-01-19", 120, "CAD");

    // Only the confirmed check counts, so the median is still 900.
    expect(await getRollingMedian(env, "YVR", "PEK", "CAD")).toBe(900);
  });

  it("is kept per currency, like everything else", async () => {
    await logScreenObservation(env, "YVR", "PEK", "2027-01-04", "2027-01-18", 800, "EUR");
    const row = db.sqlite.prepare("SELECT currency FROM price_checks").get() as { currency: string };
    expect(row.currency).toBe("EUR");
  });

  it("never claims a screened price was a deal", async () => {
    await logScreenObservation(env, "YVR", "PEK", "2027-01-04", "2027-01-18", 100, "CAD");
    const row = db.sqlite.prepare("SELECT matched_target FROM price_checks").get() as { matched_target: number };
    expect(row.matched_target).toBe(0);
  });
});
