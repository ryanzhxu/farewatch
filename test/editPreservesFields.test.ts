import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createTestEnv, insertWatch, stubNetwork, type TestDb } from "./fakeD1";
import worker from "../src/index";

const ADMIN = "https://admin.farewatch.ryanxu.dev";
const auth = { Authorization: `Basic ${btoa("admin:pw")}` };

let env: never;
let db: TestDb;

beforeEach(() => {
  const made = createTestEnv();
  env = made.env as never;
  db = made.db;
  vi.stubGlobal("fetch", vi.fn(stubNetwork({}).fetchImpl));
});
afterEach(() => vi.unstubAllGlobals());

const row = (id: string) =>
  db.sqlite.prepare(
    "SELECT name, trip_type, trip_length_min mn, trip_length_max mx, currency, max_calls_per_day cap FROM watches WHERE id = ?"
  ).get(id) as Record<string, unknown>;

/** What the admin form actually posts: no name, no trip type, no lengths. */
const formBody = {
  origin: "YVR", destinationType: "cities", destinations: ["CAN"],
  departStart: "2027-01-01", departEnd: "2027-01-10",
  returnStart: "2027-01-24", returnEnd: "2027-01-31",
  maxPriceCad: 1200, priorityWeight: 3,
};

const save = (id: string, body: Record<string, unknown> = formBody) =>
  worker.fetch(new Request(`${ADMIN}/admin/api/watches/${id}`, {
    method: "PUT",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }), env as never);

/**
 * Found in production on 2026-12-11. Three watches were opened in the admin
 * form, saved, and came back damaged: names replaced with "(owner)", trip
 * lengths cleared, and a one-way watch turned into a return. The one-way
 * change alone took its cost from 6 calls a sweep to over a thousand.
 *
 * The form has never had trip-length or trip-type inputs, so a save has
 * always sent neither -- and an absent field was read as "set it to null"
 * rather than "leave it alone".
 */
describe("saving a watch from a form that does not carry every field", () => {
  it("keeps the trip length", async () => {
    const id = insertWatch(db, { id: "w1", trip_length_min: 5, trip_length_max: 7 });
    await save(id);
    expect([row(id).mn, row(id).mx]).toEqual([5, 7]);
  });

  it("keeps a one-way one-way", async () => {
    const id = insertWatch(db, { id: "w1", trip_type: "one_way" });
    await save(id);
    expect(row(id).trip_type).toBe("one_way");
  });

  it("keeps the name", async () => {
    const id = insertWatch(db, { id: "w1", name: "China: New Year window" });
    await save(id);
    expect(row(id).name).toBe("China: New Year window");
  });

  it("keeps the daily ceiling", async () => {
    const id = insertWatch(db, { id: "w1" });
    db.sqlite.prepare("UPDATE watches SET max_calls_per_day = 3 WHERE id = ?").run(id);
    await save(id);
    expect(row(id).cap).toBe(3);
  });

  // Absent is "leave it"; a value is still a change.
  it("still changes what the form does send", async () => {
    const id = insertWatch(db, { id: "w1", trip_length_min: 5, trip_length_max: 7 });
    await save(id, { ...formBody, tripLengthMin: 2, tripLengthMax: 3 });
    expect([row(id).mn, row(id).mx]).toEqual([2, 3]);
  });

  it("can still clear a trip length deliberately", async () => {
    const id = insertWatch(db, { id: "w1", trip_length_min: 5, trip_length_max: 7 });
    await save(id, { ...formBody, tripLengthMin: null, tripLengthMax: null });
    expect([row(id).mn, row(id).mx]).toEqual([null, null]);
  });
});

// The link option is a checkbox, and a checkbox the form does not send reads
// as false -- which would silently switch it off on every save the way the
// trip lengths used to be cleared.
describe("the always-link option", () => {
  it("is kept when the form does not mention it", async () => {
    const id = insertWatch(db, { id: "w1" });
    db.sqlite.prepare("UPDATE watches SET always_link = 1 WHERE id = ?").run(id);

    await save(id);

    const row = db.sqlite.prepare("SELECT always_link a FROM watches WHERE id = ?")
      .get(id) as { a: number };
    expect(row.a).toBe(1);
  });

  it("can still be switched off deliberately", async () => {
    const id = insertWatch(db, { id: "w1" });
    db.sqlite.prepare("UPDATE watches SET always_link = 1 WHERE id = ?").run(id);

    await save(id, { ...formBody, alwaysLink: false });

    const row = db.sqlite.prepare("SELECT always_link a FROM watches WHERE id = ?")
      .get(id) as { a: number };
    expect(row.a).toBe(0);
  });
});
