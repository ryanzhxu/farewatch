import { describe, it, expect, beforeEach } from "vitest";
import { createTestEnv, type TestDb } from "./fakeD1";
import {
  pruneOldData, PRICE_CHECK_RETENTION_DAYS, AUTH_ATTEMPT_RETENTION_DAYS,
} from "../src/jobs/pruneOldData";
import { MEDIAN_WINDOW_DAYS, getRollingMedian } from "../src/lib/db";

let env: never;
let db: TestDb;

beforeEach(() => {
  const made = createTestEnv();
  env = made.env as never;
  db = made.db;
});

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

function priceCheck(checkedAt: string, price = 500) {
  db.sqlite.prepare(
    `INSERT INTO price_checks (job_type, origin, destination, date_out, date_in, source,
       flight_numbers, price, currency, matched_target, checked_at)
     VALUES ('watch','YVR','YYZ','2027-01-01','2027-01-10','serpapi','["AC 1"]',?,'CAD',0,?)`
  ).run(price, checkedAt);
}

describe("retention", () => {
  // The single constraint that matters: getRollingMedian looks back
  // MEDIAN_WINDOW_DAYS, so pruning inside that window would silently change
  // what "the usual price" means and corrupt every deal decision after it.
  it("keeps price history for longer than the median needs", () => {
    expect(PRICE_CHECK_RETENTION_DAYS).toBeGreaterThan(MEDIAN_WINDOW_DAYS);
  });

  it("deletes price checks past the retention window", async () => {
    priceCheck(daysAgo(PRICE_CHECK_RETENTION_DAYS + 10));
    priceCheck(daysAgo(5));

    const removed = await pruneOldData(env);

    const left = db.sqlite.prepare("SELECT COUNT(*) n FROM price_checks").get() as { n: number };
    expect(left.n).toBe(1);
    expect(removed.priceChecks).toBe(1);
  });

  it("does not touch anything the median still reads", async () => {
    priceCheck(daysAgo(MEDIAN_WINDOW_DAYS - 1), 400);
    priceCheck(daysAgo(MEDIAN_WINDOW_DAYS - 1), 600);

    await pruneOldData(env);

    expect(await getRollingMedian(env, "YVR", "YYZ", "CAD")).toBe(500);
  });

  it("clears stale lockout rows but keeps a live one", async () => {
    db.sqlite.prepare(
      "INSERT INTO auth_attempts (ip, failures, first_failure_at, last_failure_at) VALUES (?,?,?,?)"
    ).run("old", 3, daysAgo(AUTH_ATTEMPT_RETENTION_DAYS + 1), daysAgo(AUTH_ATTEMPT_RETENTION_DAYS + 1));
    db.sqlite.prepare(
      "INSERT INTO auth_attempts (ip, failures, first_failure_at, last_failure_at) VALUES (?,?,?,?)"
    ).run("fresh", 3, daysAgo(0), daysAgo(0));

    await pruneOldData(env);

    const rows = db.sqlite.prepare("SELECT ip FROM auth_attempts").all() as { ip: string }[];
    expect(rows.map((r) => r.ip)).toEqual(["fresh"]);
  });

  it("is safe to run when there is nothing to delete", async () => {
    const removed = await pruneOldData(env);
    expect(removed.priceChecks).toBe(0);
  });
});
