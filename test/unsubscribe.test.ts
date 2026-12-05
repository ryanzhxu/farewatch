import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createTestEnv, insertWatch, type TestDb } from "./fakeD1";
import worker from "../src/index";
import { findWatchByUnsubscribeToken, unsubscribeByToken } from "../src/lib/watches";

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
  new Request("https://cheap-flights-tracker.rxlab.workers.dev" + path, { method });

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

describe("unsubscribeByToken", () => {
  it("pauses the watch and clears the recipient so no further mail can reach them", async () => {
    insertWatch(db, { id: "w-1", active: 1, recipient_email: "friend@example.com", unsubscribe_token: TOKEN });

    const ok = await unsubscribeByToken(env, TOKEN);

    expect(ok).toBe(true);
    const row = db.sqlite.prepare("SELECT active, recipient_email FROM watches WHERE id = 'w-1'").get() as {
      active: number;
      recipient_email: string | null;
    };
    // Pausing alone is not enough: resuming the watch later would silently
    // start mailing someone who asked to be left alone.
    expect(row.active).toBe(0);
    expect(row.recipient_email).toBeNull();
  });

  it("reports failure for an unknown token and changes nothing", async () => {
    insertWatch(db, { id: "w-1", active: 1, unsubscribe_token: TOKEN });
    expect(await unsubscribeByToken(env, "0".repeat(32))).toBe(false);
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
  it("performs the unsubscribe and confirms it", async () => {
    insertWatch(db, { id: "w-1", active: 1, recipient_email: "friend@example.com", unsubscribe_token: TOKEN });

    const res = await worker.fetch(req("/u/" + TOKEN, "POST"), env);

    expect(res.status).toBe(200);
    const row = db.sqlite.prepare("SELECT active, recipient_email FROM watches WHERE id = 'w-1'").get() as {
      active: number;
      recipient_email: string | null;
    };
    expect(row.active).toBe(0);
    expect(row.recipient_email).toBeNull();
  });
});
