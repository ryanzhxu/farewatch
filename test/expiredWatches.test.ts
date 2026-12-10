import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createTestEnv, insertWatch, stubNetwork, type TestDb } from "./fakeD1";
import { expirePastWatches } from "../src/jobs/pruneOldData";
import worker from "../src/index";

let env: never;
let db: TestDb;

beforeEach(() => {
  const made = createTestEnv();
  env = made.env as never;
  db = made.db;
  vi.stubGlobal("fetch", vi.fn(stubNetwork({}).fetchImpl));
});
afterEach(() => vi.unstubAllGlobals());

const activeOf = (id: string) =>
  (db.sqlite.prepare("SELECT active FROM watches WHERE id = ?").get(id) as { active: number }).active;

const yesterday = () => new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

/**
 * A watch whose last departure date has gone by can only ever search for
 * flights nobody can take. Left running it spends real SerpApi calls on them
 * every sweep, and the budget it holds is taken from watches that still mean
 * something.
 */
describe("watches whose dates have passed", () => {
  it("stops a watch once its last departure is behind us", async () => {
    const past = insertWatch(db, { id: "w-past", depart_start: "2026-01-01", depart_end: yesterday() });

    const stopped = await expirePastWatches(env);

    expect(stopped).toBe(1);
    expect(activeOf(past)).toBe(0);
  });

  it("leaves a watch alone while any departure is still ahead", async () => {
    const live = insertWatch(db, { id: "w-live", depart_start: yesterday(), depart_end: tomorrow() });

    await expirePastWatches(env);

    expect(activeOf(live)).toBe(1);
  });

  // The whole point is the budget, so it has to stop being counted too.
  it("takes the expired watch out of the day's split", async () => {
    insertWatch(db, { id: "w-live", depart_end: tomorrow() });
    insertWatch(db, { id: "w-past", depart_end: yesterday() });
    await expirePastWatches(env);

    const res = await worker.fetch(new Request("https://admin.farewatch.ryanxu.dev/admin/api/watches", {
      headers: { Authorization: `Basic ${btoa("admin:pw")}` },
    }), env as never);
    const { budgetSplit } = await res.json() as { budgetSplit: { id: string }[] };

    expect(budgetSplit.map((b) => b.id)).toEqual(["w-live"]);
  });

  // Deactivated, never deleted: the watch is a record of something somebody
  // asked for, and the owner may want to move its dates and start it again.
  it("keeps the row", async () => {
    const past = insertWatch(db, { id: "w-past", depart_end: yesterday() });
    await expirePastWatches(env);

    const row = db.sqlite.prepare("SELECT COUNT(*) n FROM watches WHERE id = ?").get(past) as { n: number };
    expect(row.n).toBe(1);
  });

  it("does not wake a watch the owner paused by hand", async () => {
    const paused = insertWatch(db, { id: "w-paused", depart_end: tomorrow() });
    db.sqlite.prepare("UPDATE watches SET active = 0 WHERE id = ?").run(paused);

    await expirePastWatches(env);

    expect(activeOf(paused)).toBe(0);
  });

  it("says which watches it stopped, so a quiet inbox is explainable", async () => {
    insertWatch(db, { id: "w-past", depart_end: yesterday() });
    insertWatch(db, { id: "w-live", depart_end: tomorrow() });

    expect(await expirePastWatches(env)).toBe(1);
    expect(await expirePastWatches(env)).toBe(0);
  });
});

describe("the admin card", () => {
  it("calls an out-of-date watch expired, not paused", async () => {
    const html = await (await worker.fetch(new Request("https://admin.farewatch.ryanxu.dev/", {
      headers: { Authorization: `Basic ${btoa("admin:pw")}` },
    }), env as never)).text();

    expect(html).toContain("Expired");
  });
});
