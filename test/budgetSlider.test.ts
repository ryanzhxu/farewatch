import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createTestEnv, insertWatch, stubNetwork, type TestDb } from "./fakeD1";
import worker from "../src/index";
import { CALLS_PER_ACCOUNT_PER_DAY, SERPAPI_ACCOUNT_COUNT } from "../src/config";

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

const split = async () => {
  const res = await worker.fetch(
    new Request(`${ADMIN}/admin/api/watches`, { headers: auth }), env as never);
  return (await res.json()) as {
    budgetSplit: { id: string; weight: number; callsPerDay: number;
                   wantsPerDay: number; daysPerSweep: number | null }[];
  };
};

const setWeight = (id: string, weight: unknown) =>
  worker.fetch(new Request(`${ADMIN}/admin/api/watches/${id}/weight`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ weight }),
  }), env as never);

describe("what the slider needs to know", () => {
  it("reports a whole day, not one tick", async () => {
    insertWatch(db, { id: "w-a" });
    insertWatch(db, { id: "w-b" });
    const { budgetSplit } = await split();

    const total = budgetSplit.reduce((s, b) => s + b.callsPerDay, 0);
    expect(total).toBeGreaterThan(CALLS_PER_ACCOUNT_PER_DAY);
    expect(total).toBeLessThanOrEqual(CALLS_PER_ACCOUNT_PER_DAY * SERPAPI_ACCOUNT_COUNT);
  });

  // "7/day" alone cannot be judged. What makes it meaningful is what the
  // search wanted and how stale its fares therefore get.
  it("says what each search wants, and how long a full sweep takes", async () => {
    insertWatch(db);
    const [row] = (await split()).budgetSplit;

    expect(row.wantsPerDay).toBeGreaterThan(0);
    expect(row.daysPerSweep).toBeGreaterThan(0);
  });

  it("counts only watches that are running", async () => {
    const live = insertWatch(db, { id: "w-live" });
    const paused = insertWatch(db, { id: "w-paused" });
    db.sqlite.prepare("UPDATE watches SET active = 0 WHERE id = ?").run(paused);

    const ids = (await split()).budgetSplit.map((b) => b.id);
    expect(ids).toEqual([live]);
  });
});

describe("moving a slider", () => {
  it("takes calls from the others", async () => {
    const a = insertWatch(db, { id: "w-a" });
    const b = insertWatch(db, { id: "w-b" });
    const before = (await split()).budgetSplit;

    expect((await setWeight(a, 6)).status).toBe(200);
    const after = (await split()).budgetSplit;

    const get = (rows: typeof before, id: string) => rows.find((r) => r.id === id)!.callsPerDay;
    expect(get(after, a)).toBeGreaterThan(get(before, a));
    expect(get(after, b)).toBeLessThan(get(before, b));
  });

  it("keeps the day's total unchanged", async () => {
    insertWatch(db, { id: "w-a" });
    insertWatch(db, { id: "w-b" });
    const total = (rows: { callsPerDay: number }[]) =>
      rows.reduce((s, r) => s + r.callsPerDay, 0);
    const before = total((await split()).budgetSplit);

    const [first] = (await split()).budgetSplit;
    await setWeight(first.id, 5);

    expect(total((await split()).budgetSplit)).toBe(before);
  });

  it("remembers it", async () => {
    const id = insertWatch(db);
    await setWeight(id, 4);

    const row = db.sqlite.prepare("SELECT priority_weight p FROM watches WHERE id = ?")
      .get(id) as { p: number };
    expect(row.p).toBe(4);
  });

  // A weight of zero would read as "never search this", which Pause already
  // says properly; anything unbounded lets one search swamp the panel.
  it("refuses a weight that is not a sensible position on a slider", async () => {
    const id = insertWatch(db);
    for (const bad of [0, -1, 1000, "lots", null]) {
      expect((await setWeight(id, bad)).status, String(bad)).toBe(400);
    }
    const row = db.sqlite.prepare("SELECT priority_weight p FROM watches WHERE id = ?")
      .get(id) as { p: number };
    expect(row.p).toBe(1);
  });

  it("is not reachable without the password", async () => {
    const id = insertWatch(db);
    const res = await worker.fetch(new Request(`${ADMIN}/admin/api/watches/${id}/weight`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ weight: 5 }),
    }), env as never);

    expect(res.status).toBe(401);
  });
});

describe("the card", () => {
  it("draws a slider and what it means", async () => {
    const res = await worker.fetch(
      new Request(`${ADMIN}/`, { headers: auth }), env as never);
    const html = await res.text();

    expect(html).toContain('class="budget"');
    expect(html).toContain("SEARCHES A DAY");
    expect(html).toMatch(/wants \$\{|wants /);
    expect(html).toContain("full refresh");
  });

  it("shows the day's commitment above the grid", async () => {
    const html = await (await worker.fetch(
      new Request(`${ADMIN}/`, { headers: auth }), env as never)).text();

    expect(html).toContain("TODAY'S SEARCHES");
  });
});
