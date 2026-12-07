import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createTestEnv, stubNetwork, type TestDb } from "./fakeD1";
import worker from "../src/index";

const PUBLIC = "https://farewatch.ryanxu.dev";
const OLD_PUBLIC = "https://farewatcher.ryanxu.dev";
const ADMIN = "https://admin.farewatch.ryanxu.dev";

let env: never;
let db: TestDb;

beforeEach(() => {
  const made = createTestEnv();
  env = made.env as never;
  db = made.db;
  vi.stubGlobal("fetch", vi.fn(stubNetwork({}).fetchImpl));
});
afterEach(() => vi.unstubAllGlobals());

describe("public host", () => {
  it("serves the subscribe form at the root, with no password and no redirect", async () => {
    const res = await worker.fetch(new Request(`${PUBLIC}/`), env as never);

    expect(res.status).toBe(200);
    expect(res.headers.get("Location")).toBeNull();
    expect(await res.text()).toContain("Get told when your flight gets cheap");
  });

  it("does not expose the admin surface at all", async () => {
    for (const path of ["/admin", "/admin/login", "/admin/api/watches"]) {
      const res = await worker.fetch(new Request(`${PUBLIC}${path}`), env as never);
      expect(res.status, `${path} must not exist on the public host`).toBe(404);
    }
  });

  // Links already delivered point at the old hostname and must keep working.
  it("still resolves unsubscribe links on both public hostnames", async () => {
    for (const host of [PUBLIC, OLD_PUBLIC]) {
      const res = await worker.fetch(new Request(`${host}/u/${"0".repeat(32)}`), env as never);
      expect(res.status, host).toBe(404);          // dead token, but handled
      expect(res.headers.get("Location")).toBeNull();
    }
  });
});

describe("admin host", () => {
  it("sends an unauthenticated visitor to the login page", async () => {
    const res = await worker.fetch(new Request(`${ADMIN}/`), env as never);
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("/admin/login");
  });

  it("serves the login page", async () => {
    const res = await worker.fetch(new Request(`${ADMIN}/admin/login`), env as never);
    expect(res.status).toBe(200);
  });

  it("lets a signed-in operator reach the admin page", async () => {
    const out = await worker.fetch(new Request(`${ADMIN}/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password: "pw" }).toString(),
    }), env as never);
    const cookie = (out.headers.get("Set-Cookie") ?? "").split(";")[0];

    const res = await worker.fetch(new Request(`${ADMIN}/`, { headers: { Cookie: cookie } }), env as never);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Farewatch Admin");
  });

  it("does not serve the public form", async () => {
    const out = await worker.fetch(new Request(`${ADMIN}/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password: "pw" }).toString(),
    }), env as never);
    const cookie = (out.headers.get("Set-Cookie") ?? "").split(";")[0];

    const res = await worker.fetch(new Request(`${ADMIN}/`, { headers: { Cookie: cookie } }), env as never);
    expect(await res.text()).not.toContain("Get told when your flight gets cheap");
  });
});

// The form is useless on a public host if it posts somewhere that 404s there.
describe("public submissions", () => {
  const body = (over: Record<string, unknown> = {}) => JSON.stringify({
    name: "Priya N.", email: "priya@example.com", origin: "YVR", destinations: ["YYZ"],
    departStart: "2027-05-01", departEnd: "2027-05-31",
    returnStart: "2027-05-08", returnEnd: "2027-06-09", maxPriceCad: 900,
    tripLengthMin: 5, tripLengthMax: 9, ...over,
  });
  const post = (b: string, ip = "198.51.100.5") =>
    worker.fetch(new Request(`${PUBLIC}/api/requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip },
      body: b,
    }), env as never);

  it("accepts a submission with no password", async () => {
    const res = await post(body());
    expect(res.status).toBe(200);
    expect((db.sqlite.prepare("SELECT COUNT(*) n FROM requests").get() as { n: number }).n).toBe(1);
  });

  it("applies the same validation as the admin path", async () => {
    expect((await post(body({ email: "nope" }))).status).toBe(400);
  });

  it("applies the same cost ceiling", async () => {
    const res = await post(body({ tripLengthMin: null, tripLengthMax: null }));
    expect(res.status).toBe(400);
  });

  // A public write endpoint with no limit is an invitation to fill the queue.
  it("rate-limits one address", async () => {
    for (let i = 0; i < 5; i++) {
      expect((await post(body({ email: `p${i}@example.com` }))).status).toBe(200);
    }
    const blocked = await post(body({ email: "p6@example.com" }));

    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBeTruthy();
  });

  it("keeps separate budgets per address", async () => {
    for (let i = 0; i < 5; i++) await post(body({ email: `a${i}@example.com` }), "198.51.100.9");
    const other = await post(body({ email: "b@example.com" }), "203.0.113.77");

    expect(other.status).toBe(200);
  });

  it("is not reachable on the admin host", async () => {
    const res = await worker.fetch(new Request(`${ADMIN}/api/requests`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: body(),
    }), env as never);
    // Admin host still demands auth for its own API.
    expect(res.status).toBe(401);
  });
});
