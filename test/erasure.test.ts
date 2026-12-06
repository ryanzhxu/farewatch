import { describe, it, expect, beforeEach } from "vitest";
import { createTestEnv, insertWatch, type TestDb } from "./fakeD1";
import { eraseByToken } from "../src/lib/watches";
import { createRequest } from "../src/lib/requests";

let env: never;
let db: TestDb;
const TOKEN = "a".repeat(32);
const OTHER = "b".repeat(32);

beforeEach(() => {
  const made = createTestEnv();
  env = made.env as never;
  db = made.db;
});

const count = (sql: string, ...args: unknown[]) =>
  (db.sqlite.prepare(sql).get(...args) as { n: number }).n;

describe("erasure on unsubscribe", () => {
  // D1, chosen 2026-12-06: one action, and it erases rather than deactivates.
  it("deletes every watch belonging to that person, not just the one clicked", async () => {
    insertWatch(db, { id: "w1", recipient_email: "friend@example.com", unsubscribe_token: TOKEN });
    insertWatch(db, { id: "w2", recipient_email: "friend@example.com", unsubscribe_token: "c".repeat(32) });

    expect(await eraseByToken(env, TOKEN)).toBe(true);

    expect(count("SELECT COUNT(*) n FROM watches")).toBe(0);
  });

  it("deletes the client record, so the address is genuinely gone", async () => {
    insertWatch(db, { id: "w1", recipient_email: "friend@example.com", unsubscribe_token: TOKEN });
    expect(count("SELECT COUNT(*) n FROM clients WHERE email IS NOT NULL")).toBeGreaterThan(0);

    await eraseByToken(env, TOKEN);

    expect(count("SELECT COUNT(*) n FROM clients WHERE lower(email) = 'friend@example.com'")).toBe(0);
  });

  it("deletes their pending and decided requests too", async () => {
    insertWatch(db, { id: "w1", recipient_email: "friend@example.com", unsubscribe_token: TOKEN });
    await createRequest(env, {
      name: "Friend", email: "friend@example.com", origin: "YVR", destinations: ["YYZ"],
      departStart: "2027-04-01", departEnd: "2027-06-30",
      returnStart: "2027-04-10", returnEnd: "2027-07-10", maxPriceCad: 900,
    });

    await eraseByToken(env, TOKEN);

    expect(count("SELECT COUNT(*) n FROM requests")).toBe(0);
  });

  // price_checks carry no name and no address -- route, date and price only --
  // and they feed the rolling median every watch depends on. Deleting them
  // would degrade the product for everyone else to remove nothing personal.
  it("keeps the anonymous fare history", async () => {
    insertWatch(db, { id: "w1", recipient_email: "friend@example.com", unsubscribe_token: TOKEN });
    db.sqlite.prepare(
      `INSERT INTO price_checks (job_type,origin,destination,date_out,date_in,source,flight_numbers,price,currency,matched_target,checked_at)
       VALUES ('watch','YVR','YYZ','2027-01-01','2027-01-10','serpapi','["AC 1"]',500,'CAD',0,?)`
    ).run(new Date().toISOString());

    await eraseByToken(env, TOKEN);

    expect(count("SELECT COUNT(*) n FROM price_checks")).toBe(1);
  });

  it("leaves another person's data entirely alone", async () => {
    insertWatch(db, { id: "mine", recipient_email: "friend@example.com", unsubscribe_token: TOKEN });
    insertWatch(db, { id: "theirs", recipient_email: "other@example.com", unsubscribe_token: OTHER });

    await eraseByToken(env, TOKEN);

    expect(count("SELECT COUNT(*) n FROM watches WHERE id = 'theirs'")).toBe(1);
    expect(count("SELECT COUNT(*) n FROM clients WHERE lower(email) = 'other@example.com'")).toBe(1);
  });

  it("reports failure for a token that no longer exists", async () => {
    expect(await eraseByToken(env, TOKEN)).toBe(false);
  });

  // The token is deleted along with the watch, so a second press of the same
  // link must not report success a second time.
  it("is not reusable", async () => {
    insertWatch(db, { id: "w1", recipient_email: "friend@example.com", unsubscribe_token: TOKEN });
    expect(await eraseByToken(env, TOKEN)).toBe(true);
    expect(await eraseByToken(env, TOKEN)).toBe(false);
  });
});
