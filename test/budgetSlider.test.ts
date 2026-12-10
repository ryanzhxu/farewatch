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
                   wantsPerDay: number; daysPerSweep: number | null;
                   maxCallsPerDay: number | null }[];
  };
};

// Design V-A: the sliders are moved freely and saved together, so the API
// takes the whole set at once. One request per slider would leave a half
// applied split on a dropped connection, with no way to tell which half.
const saveWeights = (weights: Record<string, unknown>, caps?: Record<string, unknown>) =>
  worker.fetch(new Request(`${ADMIN}/admin/api/watches/budget`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ weights, caps }),
  }), env as never);

const previewWeights = (weights: Record<string, unknown>, caps?: Record<string, unknown>) =>
  worker.fetch(new Request(`${ADMIN}/admin/api/watches/budget/preview`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/json" },
    body: JSON.stringify({ weights, caps }),
  }), env as never);

const setWeight = (id: string, weight: unknown) => saveWeights({ [id]: weight });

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

// Reported 2026-12-09: the number beside a slider did not move while
// dragging, and moving one card's slider left the others untouched.
describe("the slider responds", () => {
  const page = async () => {
    const res = await worker.fetch(
      new Request(`${ADMIN}/`, { headers: auth }), env as never);
    return res.text();
  };

  it("responds while the thumb is moving", async () => {
    const html = await page();
    // oninput, not onchange: onchange fires on release, so the card would
    // sit unchanged for the whole drag.
    expect(html).toMatch(/oninput="[^"]*stageWeight/);
  });

  it("redraws every card once changes are applied, not just the one touched", async () => {
    const html = await page();
    const js = html.slice(html.indexOf("<script>"), html.lastIndexOf("</script>"));
    const fn = js.slice(js.indexOf("async function applyWeights"));
    expect(fn.slice(0, 800)).toContain("loadWatches()");
  });

  // The admin form's rows stayed side by side at every width, unlike the
  // public form's, so four date fields were squeezed into two columns on a
  // phone.
  it("stacks the form's paired fields on a narrow screen", async () => {
    const html = await page();
    const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>"))
      .replace(/\/\*[\s\S]*?\*\//g, "");
    const narrow = css.slice(css.indexOf("@media (max-width: 560px)"));
    expect(narrow).toMatch(/\.row\s*\{[^}]*flex-direction:\s*column/);

    // The city-picker override has to come AFTER the base .cityRow rules or
    // it loses on source order -- the first version of this fix did nothing
    // for exactly that reason, and the CSS still read correctly.
    expect(css.lastIndexOf("flex: 1 1 100%")).toBeGreaterThan(css.indexOf(".cityRow .ac { flex: 1; }"));
  });
});

// The public form asks for an email and nothing else. The admin form asked
// for a name as well, which then had to be invented for every watch the
// owner created and duplicated what the email already said.
describe("the new-watch form", () => {
  const page = async () =>
    (await worker.fetch(new Request(`${ADMIN}/`, { headers: auth }), env as never)).text();

  it("does not ask for a name", async () => {
    const html = await page();
    expect(html).not.toMatch(/<label>Name<input/);
    // The email is the only identity the form now asks for, as on the
    // public one.
    expect(html).toContain('id="recipientEmail"');
  });

  it("names the watch after the address it mails", async () => {
    const res = await worker.fetch(new Request(`${ADMIN}/admin/api/watches`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        origin: "YVR", destinationType: "cities", destinations: ["YYZ"],
        departStart: "2027-05-01", departEnd: "2027-05-10",
        returnStart: "2027-05-08", returnEnd: "2027-05-20",
        maxPriceCad: 900, priorityWeight: 1, recipientEmail: "sam@example.com",
      }),
    }), env as never);

    expect(res.status).toBe(201);
    const row = db.sqlite.prepare("SELECT name FROM watches").get() as { name: string };
    expect(row.name).toBe("sam@example.com");
  });

  it("calls an owner's own watch something a person can read", async () => {
    await worker.fetch(new Request(`${ADMIN}/admin/api/watches`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({
        origin: "YVR", destinationType: "cities", destinations: ["YYZ"],
        departStart: "2027-05-01", departEnd: "2027-05-10",
        returnStart: "2027-05-08", returnEnd: "2027-05-20",
        maxPriceCad: 900, priorityWeight: 1,
      }),
    }), env as never);

    const row = db.sqlite.prepare("SELECT name FROM watches").get() as { name: string };
    expect(row.name).toMatch(/\w/);
    expect(row.name).not.toBe("undefined");
  });

  // Reported on a real phone, where my emulator could not see it: with
  // viewport-fit=cover the sheet extends under the rounded corners, so its
  // own padding is no longer the whole story.
  it("keeps the inputs clear of the screen edge", async () => {
    const css = (await page()).slice(0, 20000);
    expect(css).toContain("env(safe-area-inset-right)");
    expect(css).toContain("env(safe-area-inset-left)");
  });
});

// Design V-A, chosen 2026-12-09. Writing on finger-up meant a stray touch
// silently changed how much of the day a subscriber gets, with no moment at
// which you could see what you were about to do.
describe("saving a set of changes", () => {
  it("shows what the split would become, without writing anything", async () => {
    const a = insertWatch(db, { id: "w-a" });
    const b = insertWatch(db, { id: "w-b", pool_type: null });
    const before = (await split()).budgetSplit;

    const res = await previewWeights({ [a]: 6 });
    const preview = (await res.json() as { budgetSplit: typeof before }).budgetSplit;

    expect(res.status).toBe(200);
    const at = (rows: typeof before, id: string) => rows.find((r) => r.id === id)!.callsPerDay;
    expect(at(preview, a)).toBeGreaterThan(at(before, a));
    // and the database is untouched
    const row = db.sqlite.prepare("SELECT priority_weight p FROM watches WHERE id = ?")
      .get(a) as { p: number };
    expect(row.p).toBe(1);
    expect(b).toBeTruthy();
  });

  it("saves every change in one go", async () => {
    const a = insertWatch(db, { id: "w-a" });
    const b = insertWatch(db, { id: "w-b" });

    expect((await saveWeights({ [a]: 5, [b]: 3 })).status).toBe(200);

    const rows = db.sqlite.prepare("SELECT id, priority_weight p FROM watches ORDER BY id")
      .all() as { id: string; p: number }[];
    expect(rows.map((r) => r.p)).toEqual([5, 3]);
  });

  // Half a split applied is worse than none: the numbers on screen would
  // describe neither what was asked for nor what is stored.
  it("writes nothing at all if any one of them is wrong", async () => {
    const a = insertWatch(db, { id: "w-a" });
    const b = insertWatch(db, { id: "w-b" });

    const res = await saveWeights({ [a]: 5, [b]: 99 });

    expect(res.status).toBe(400);
    const rows = db.sqlite.prepare("SELECT priority_weight p FROM watches").all() as { p: number }[];
    expect(rows.every((r) => r.p === 1)).toBe(true);
  });

  it("needs the password", async () => {
    const res = await worker.fetch(new Request(`${ADMIN}/admin/api/watches/budget`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ weights: { x: 2 } }),
    }), env as never);
    expect(res.status).toBe(401);
  });
});

describe("the save bar", () => {
  const page = async () =>
    (await worker.fetch(new Request(`${ADMIN}/`, { headers: auth }), env as never)).text();

  it("exists, hidden, with a way to abandon the changes", async () => {
    const html = await page();
    expect(html).toMatch(/id="savebar"[^>]*hidden/);
    expect(html).toContain("discardWeights");
  });

  it("no longer writes when the thumb is released", async () => {
    const html = await page();
    const at = html.indexOf('class="weight"');
    const slider = html.slice(at - 200, at + 400);

    expect(slider).not.toContain("setWeight(");
    expect(slider).toContain("stageWeight");
  });

  it("confirms in calls a day, not in weights", async () => {
    const html = await page();
    expect(html).toContain("Apply these changes?");
    expect(html).toMatch(/\/day/);
  });
});

// A ceiling is a different statement from a priority, and the card has to
// carry it or the numbers look arbitrary: a watch wanting 16 and getting 1
// is a decision, not a squeeze.
describe("a per-watch ceiling", () => {
  it("is reported beside what the watch wants and gets", async () => {
    const id = insertWatch(db, { id: "w-a" });
    db.sqlite.prepare("UPDATE watches SET max_calls_per_day = 1 WHERE id = ?").run(id);

    const [row] = (await split()).budgetSplit;
    expect(row.maxCallsPerDay).toBe(1);
    expect(row.callsPerDay).toBe(1);
  });

  it("is absent when nobody set one", async () => {
    insertWatch(db, { id: "w-a" });
    const [row] = (await split()).budgetSplit;
    expect(row.maxCallsPerDay).toBeNull();
  });
});

// The ceiling existed in the database and the allocator before it existed on
// screen; setting one still meant hand-written SQL.
describe("setting a ceiling from the card", () => {
  it("offers a field beside the slider", async () => {
    insertWatch(db, { id: "w-a" });
    const html = await (await worker.fetch(
      new Request(`${ADMIN}/`, { headers: auth }), env as never)).text();

    expect(html).toContain('class="cap"');
    expect(html).toContain("stageCap");
    expect(html).toContain("no cap");
  });

  it("previews what a ceiling would do, writing nothing", async () => {
    const a = insertWatch(db, { id: "w-a" });
    insertWatch(db, { id: "w-b" });

    const res = await previewWeights({}, { [a]: 1 });
    const { budgetSplit } = await res.json() as { budgetSplit: { id: string; callsPerDay: number }[] };

    expect(budgetSplit.find((r) => r.id === a)!.callsPerDay).toBe(1);
    const row = db.sqlite.prepare("SELECT max_calls_per_day m FROM watches WHERE id = ?")
      .get(a) as { m: number | null };
    expect(row.m).toBeNull();
  });

  it("saves it", async () => {
    const a = insertWatch(db, { id: "w-a" });

    expect((await saveWeights({}, { [a]: 3 })).status).toBe(200);

    const row = db.sqlite.prepare("SELECT max_calls_per_day m FROM watches WHERE id = ?")
      .get(a) as { m: number };
    expect(row.m).toBe(3);
  });

  // An empty field is how a ceiling is removed; it must not read as zero,
  // which would mean "never search this".
  it("clears it when the field is emptied", async () => {
    const a = insertWatch(db, { id: "w-a" });
    db.sqlite.prepare("UPDATE watches SET max_calls_per_day = 2 WHERE id = ?").run(a);

    expect((await saveWeights({}, { [a]: null })).status).toBe(200);

    const row = db.sqlite.prepare("SELECT max_calls_per_day m FROM watches WHERE id = ?")
      .get(a) as { m: number | null };
    expect(row.m).toBeNull();
  });

  it("refuses a ceiling that is not a sensible number of calls", async () => {
    const a = insertWatch(db, { id: "w-a" });
    for (const bad of [0, -2, 1.5, 999, "lots"]) {
      expect((await saveWeights({}, { [a]: bad })).status, String(bad)).toBe(400);
    }
    const row = db.sqlite.prepare("SELECT max_calls_per_day m FROM watches WHERE id = ?")
      .get(a) as { m: number | null };
    expect(row.m).toBeNull();
  });

  it("applies a weight and a ceiling together", async () => {
    const a = insertWatch(db, { id: "w-a" });

    expect((await saveWeights({ [a]: 4 }, { [a]: 2 })).status).toBe(200);

    const row = db.sqlite.prepare("SELECT priority_weight w, max_calls_per_day m FROM watches WHERE id = ?")
      .get(a) as { w: number; m: number };
    expect([row.w, row.m]).toEqual([4, 2]);
  });
});
