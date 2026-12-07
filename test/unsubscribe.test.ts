import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createTestEnv, insertWatch, type TestDb } from "./fakeD1";
import worker from "../src/index";
import { renderUnsubscribeConfirm } from "../src/public/unsubscribePage";
import { findWatchByUnsubscribeToken, eraseByToken } from "../src/lib/watches";

const TOKEN = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6";

let db: TestDb;
let env: never;

beforeEach(() => {
  const made = createTestEnv();
  env = made.env as never;
  db = made.db;
});
afterEach(() => vi.unstubAllGlobals());

const req = (path: string, method = "GET") =>
  new Request("https://farewatch.rxlab.workers.dev" + path, { method });

describe("unsubscribe token lookup", () => {
  it("finds the watch that owns a token", async () => {
    insertWatch(db, { id: "w-1", name: "Friend watch", unsubscribe_token: TOKEN });
    const w = await findWatchByUnsubscribeToken(env, TOKEN);
    expect(w?.id).toBe("w-1");
  });

  it("returns null for a token nobody owns", async () => {
    insertWatch(db, { id: "w-1", unsubscribe_token: TOKEN });
    expect(await findWatchByUnsubscribeToken(env, "deadbeef".repeat(4))).toBeNull();
  });
});

describe("eraseByToken", () => {
  it("erases the watch entirely so no further mail can reach them", async () => {
    insertWatch(db, { id: "w-1", active: 1, recipient_email: "friend@example.com", unsubscribe_token: TOKEN });

    const ok = await eraseByToken(env, TOKEN);

    expect(ok).toBe(true);
    const row = db.sqlite.prepare("SELECT active, recipient_email FROM watches WHERE id = 'w-1'").get() as { active: number; recipient_email: string | null } | undefined;
    // Erasure, not pausing: a paused row could be resumed later and silently
    // start mailing someone who asked to be left alone.
    expect(row).toBeUndefined();
  });

  it("reports failure for an unknown token and changes nothing", async () => {
    insertWatch(db, { id: "w-1", active: 1, unsubscribe_token: TOKEN });
    expect(await eraseByToken(env, "0".repeat(32))).toBe(false);
    const row = db.sqlite.prepare("SELECT active FROM watches WHERE id = 'w-1'").get() as { active: number };
    expect(row.active).toBe(1);
  });
});

describe("GET /u/:token", () => {
  it("shows a confirmation page WITHOUT unsubscribing", async () => {
    // Mail clients and security scanners prefetch links. If GET performed the
    // action, a friend would be silently unsubscribed by their own inbox.
    insertWatch(db, { id: "w-1", active: 1, unsubscribe_token: TOKEN });

    const res = await worker.fetch(req("/u/" + TOKEN), env);

    expect(res.status).toBe(200);
    expect((await res.text()).toLowerCase()).toContain("unsubscribe");
    const row = db.sqlite.prepare("SELECT active FROM watches WHERE id = 'w-1'").get() as { active: number };
    expect(row.active).toBe(1);
  });

  it("needs no admin password", async () => {
    insertWatch(db, { id: "w-1", unsubscribe_token: TOKEN });
    const res = await worker.fetch(req("/u/" + TOKEN), env);
    expect(res.status).not.toBe(401);
  });

  it("404s on an unknown token", async () => {
    const res = await worker.fetch(req("/u/" + "f".repeat(32)), env);
    expect(res.status).toBe(404);
  });
});

describe("POST /u/:token", () => {
  it("performs the erasure and confirms it", async () => {
    insertWatch(db, { id: "w-1", active: 1, recipient_email: "friend@example.com", unsubscribe_token: TOKEN });

    const res = await worker.fetch(req("/u/" + TOKEN, "POST"), env);

    expect(res.status).toBe(200);
    const row = db.sqlite.prepare("SELECT active, recipient_email FROM watches WHERE id = 'w-1'").get() as { active: number; recipient_email: string | null } | undefined;
    expect(row).toBeUndefined();
  });
});

// Design U-D, chosen 2026-12-07. The page used to show the watch's internal
// name -- "Friend watch: ruther_yyz" -- a label the owner wrote for himself
// that the recipient has never seen.
describe("what the confirm page identifies", () => {
  const watch = {
    origin: "YVR",
    cities: [{ code: "YYZ" }],
    name: "Friend watch: ruther_yyz",
    recipientEmail: "friend@example.com",
  };

  it("shows the address about to be deleted", () => {
    expect(renderUnsubscribeConfirm("t".repeat(32), watch)).toContain("friend@example.com");
  });

  it("never shows the internal watch name", () => {
    const html = renderUnsubscribeConfirm("t".repeat(32), watch);
    expect(html).not.toContain("Friend watch");
    expect(html).not.toContain("ruther_yyz");
  });

  // The button deletes EVERY search this person has, not just the one whose
  // link they followed. Naming a route implies otherwise, which is exactly
  // the misunderstanding the page exists to prevent.
  it("does not name a route, because the action is not route-scoped", () => {
    const html = renderUnsubscribeConfirm("t".repeat(32), watch);
    expect(html).not.toContain("YVR");
    expect(html).not.toContain("YYZ");
  });

  it("escapes the address rather than trusting it", () => {
    const html = renderUnsubscribeConfirm("t".repeat(32), {
      ...watch, recipientEmail: '<script>alert(1)</script>@x.com',
    });
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });

  // A watch that mails the owner has no recipient address on it.
  it("renders without an address rather than printing null", () => {
    const html = renderUnsubscribeConfirm("t".repeat(32), { ...watch, recipientEmail: null });
    expect(html).not.toContain("null");
    expect(html).toContain("Stop watching?");
  });
});
