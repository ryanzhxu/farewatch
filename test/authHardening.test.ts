import { describe, it, expect, beforeEach } from "vitest";
import { createTestEnv, type TestDb } from "./fakeD1";
import { secretsMatch } from "../src/admin/auth";
import { recordAuthFailure, isLockedOut, clearAuthFailures, MAX_FAILURES } from "../src/lib/authThrottle";
import worker from "../src/index";

let env: never;
let db: TestDb;

beforeEach(() => {
  const made = createTestEnv();
  env = made.env as never;
  db = made.db;
});

describe("secretsMatch", () => {
  it("accepts the right secret and rejects a wrong one", async () => {
    expect(await secretsMatch("hunter2", "hunter2")).toBe(true);
    expect(await secretsMatch("hunter2", "hunter3")).toBe(false);
  });

  // A plain === short-circuits on the first differing character. Comparing
  // digests instead means every comparison does the same work regardless of
  // how much of the guess was right, and also hides the secret's length.
  it("rejects a guess that is a prefix of the real secret", async () => {
    expect(await secretsMatch("hunt", "hunter2")).toBe(false);
    expect(await secretsMatch("hunter2longer", "hunter2")).toBe(false);
  });

  it("rejects empty input", async () => {
    expect(await secretsMatch("", "hunter2")).toBe(false);
    expect(await secretsMatch("hunter2", "")).toBe(false);
  });

  // THE dangerous case, and the only one the empty-guard actually changes:
  // without it, two empty strings hash identically and match, so a Worker
  // deployed with an unset secret would be wide open rather than closed.
  it("refuses to match when BOTH sides are empty", async () => {
    expect(await secretsMatch("", "")).toBe(false);
  });
});

describe("auth throttling", () => {
  const IP = "203.0.113.7";

  it("allows attempts below the limit", async () => {
    for (let i = 0; i < MAX_FAILURES - 1; i++) await recordAuthFailure(env, IP);
    expect(await isLockedOut(env, IP)).toBe(false);
  });

  // Deriving the loop count from MAX_FAILURES means raising the constant to a
  // useless number keeps every test green. This pins an absolute ceiling.
  it("locks out within a small, fixed number of attempts", async () => {
    expect(MAX_FAILURES).toBeLessThanOrEqual(20);
    for (let i = 0; i < 20; i++) await recordAuthFailure(env, "198.51.100.77");
    expect(await isLockedOut(env, "198.51.100.77")).toBe(true);
  });

  it("locks out once the limit is reached", async () => {
    for (let i = 0; i < MAX_FAILURES; i++) await recordAuthFailure(env, IP);
    expect(await isLockedOut(env, IP)).toBe(true);
  });

  it("keeps separate budgets per address", async () => {
    for (let i = 0; i < MAX_FAILURES; i++) await recordAuthFailure(env, IP);
    expect(await isLockedOut(env, "198.51.100.4")).toBe(false);
  });

  it("forgets failures once the window has passed", async () => {
    for (let i = 0; i < MAX_FAILURES; i++) await recordAuthFailure(env, IP);
    db.sqlite.prepare("UPDATE auth_attempts SET first_failure_at = ?, last_failure_at = ?")
      .run("2020-01-01T00:00:00.000Z", "2020-01-01T00:00:00.000Z");

    expect(await isLockedOut(env, IP)).toBe(false);
  });

  // Otherwise a day of honest typos would eventually lock the owner out of
  // their own admin page.
  it("clears the count after a successful login", async () => {
    for (let i = 0; i < MAX_FAILURES; i++) await recordAuthFailure(env, IP);
    await clearAuthFailures(env, IP);
    expect(await isLockedOut(env, IP)).toBe(false);
  });
});

describe("admin surface under repeated wrong passwords", () => {
  const ADMIN = "https://admin.farewatch.ryanxu.dev";
  const req = (pw: string) =>
    new Request(`${ADMIN}/`, { headers: { Authorization: `Basic ${btoa(`admin:${pw}`)}`, "CF-Connecting-IP": "203.0.113.9" } });

  it("answers 429 instead of 401 once the limit is hit", async () => {
    for (let i = 0; i < MAX_FAILURES; i++) {
      const r = await worker.fetch(req("wrong"), env as never);
      // A browser request to an admin page now redirects to the login page
      // rather than 401-ing with a dialog; either counts as refused.
      expect([302, 401]).toContain(r.status);
    }
    const blocked = await worker.fetch(req("wrong"), env as never);

    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBeTruthy();
  });

  // The lockout must hold even for the RIGHT password, or an attacker who
  // guesses correctly on attempt 500 simply walks in.
  it("stays locked even when the correct password arrives", async () => {
    for (let i = 0; i < MAX_FAILURES; i++) await worker.fetch(req("wrong"), env as never);
    const correct = await worker.fetch(req("pw"), env as never);

    expect(correct.status).toBe(429);
  });

  it("lets the right password through when not locked out", async () => {
    const ok = await worker.fetch(req("pw"), env as never);
    expect(ok.status).toBe(200);
  });
});

// The /run/* token gate sits ABOVE the admin block, so mutations there were
// invisible to the admin tests -- five of seven survived the first pass for
// exactly this reason.
describe("/run/* under repeated wrong tokens", () => {
  const HOST = "https://admin.farewatch.ryanxu.dev";
  const run = (token: string, ip = "203.0.113.55") =>
    new Request(`${HOST}/run/test-email?token=${token}`, { headers: { "CF-Connecting-IP": ip } });

  it("answers 429 once the limit is hit", async () => {
    for (let i = 0; i < MAX_FAILURES; i++) {
      expect((await worker.fetch(run("wrong"), env as never)).status).toBe(401);
    }
    const blocked = await worker.fetch(run("wrong"), env as never);

    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBeTruthy();
  });

  it("stays locked even when the correct token arrives", async () => {
    for (let i = 0; i < MAX_FAILURES; i++) await worker.fetch(run("wrong"), env as never);
    expect((await worker.fetch(run("token"), env as never)).status).toBe(429);
  });

  // A caller controls X-Forwarded-For. If the throttle keyed off it, an
  // attacker would reset their own budget on every request.
  it("keys the budget off CF-Connecting-IP, not a header the caller controls", async () => {
    const spoof = (xff: string) =>
      new Request(`${HOST}/run/test-email?token=wrong`, {
        headers: { "CF-Connecting-IP": "203.0.113.90", "X-Forwarded-For": xff },
      });

    // Same real IP, a different forged X-Forwarded-For each time.
    for (let i = 0; i < MAX_FAILURES; i++) await worker.fetch(spoof(`10.0.0.${i}`), env as never);

    expect((await worker.fetch(spoof("10.0.0.254"), env as never)).status).toBe(429);
    // A genuinely different edge IP is unaffected.
    expect((await worker.fetch(run("wrong", "203.0.113.91"), env as never)).status).toBe(401);
  });
});
