import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createTestEnv, stubNetwork, type TestDb } from "./fakeD1";
import worker from "../src/index";
import { MAX_FAILURES } from "../src/lib/authThrottle";
import { SESSION_COOKIE } from "../src/admin/session";

const HOST = "https://admin.farewatch.ryanxu.dev";
let env: never;
let db: TestDb;

beforeEach(() => {
  const made = createTestEnv();
  env = made.env as never;
  db = made.db;
  vi.stubGlobal("fetch", vi.fn(stubNetwork({}).fetchImpl));
});
afterEach(() => vi.unstubAllGlobals());

const login = (password: string, ip = "203.0.113.20") =>
  new Request(`${HOST}/admin/login`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": ip },
    body: new URLSearchParams({ password }).toString(),
  });

const cookieFrom = (res: Response) => (res.headers.get("Set-Cookie") ?? "").split(";")[0];

describe("admin login", () => {
  it("serves the login page without any credentials", async () => {
    const res = await worker.fetch(new Request(`${HOST}/admin/login`), env as never);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("ADMIN");
  });

  // THE reason this page exists: the browser's dialog cannot be replaced
  // while a 401 carries WWW-Authenticate, and it can never show a lockout.
  it("sends an unauthenticated visitor to the login page, not a browser dialog", async () => {
    const res = await worker.fetch(new Request(`${HOST}/`), env as never);

    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("/admin/login");
    expect(res.headers.get("WWW-Authenticate")).toBeNull();
  });

  it("issues a session cookie on the right password", async () => {
    const res = await worker.fetch(login("pw"), env as never);

    expect(res.status).toBe(302);
    const cookie = res.headers.get("Set-Cookie") ?? "";
    expect(cookie).toContain(SESSION_COOKIE);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
  });

  it("lets that cookie through to the admin page", async () => {
    const cookie = cookieFrom(await worker.fetch(login("pw"), env as never));
    const res = await worker.fetch(new Request(`${HOST}/`, { headers: { Cookie: cookie } }), env as never);

    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Farewatch Admin");
  });

  it("re-renders the page with a message on a wrong password, and sets no cookie", async () => {
    const res = await worker.fetch(login("wrong"), env as never);

    expect(res.status).toBe(401);
    expect(res.headers.get("Set-Cookie")).toBeNull();
    expect(await res.text()).toMatch(/not right|incorrect|wrong/i);
  });

  it("shows the lockout instead of the browser silently re-prompting", async () => {
    for (let i = 0; i < MAX_FAILURES; i++) await worker.fetch(login("wrong"), env as never);
    const res = await worker.fetch(login("wrong"), env as never);

    expect(res.status).toBe(429);
    expect(await res.text()).toMatch(/too many/i);
  });

  it("rejects a forged cookie", async () => {
    const res = await worker.fetch(
      new Request(`${HOST}/`, { headers: { Cookie: `${SESSION_COOKIE}=9999999999.deadbeef` } }), env as never);
    expect(res.status).toBe(302);
  });

  it("logs out by clearing the cookie", async () => {
    const cookie = cookieFrom(await worker.fetch(login("pw"), env as never));
    const res = await worker.fetch(
      new Request(`${HOST}/admin/logout`, { method: "POST", headers: { Cookie: cookie } }), env as never);

    expect(res.headers.get("Set-Cookie")).toContain("Max-Age=0");
  });

  // Scripts and curl still need a way in that does not involve a browser.
  it("still accepts Basic auth for the API, without advertising it", async () => {
    const res = await worker.fetch(
      new Request(`${HOST}/api/watches`, { headers: { Authorization: `Basic ${btoa("admin:pw")}` } }), env as never);

    expect(res.status).toBe(200);
    expect(res.headers.get("WWW-Authenticate")).toBeNull();
  });

  it("answers an unauthenticated API call with 401 JSON rather than a redirect", async () => {
    const res = await worker.fetch(new Request(`${HOST}/api/watches`), env as never);

    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toBeNull();
  });
});
