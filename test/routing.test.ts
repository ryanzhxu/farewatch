import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createTestEnv, stubNetwork } from "./fakeD1";
import worker from "../src/index";

// The custom domains normalise EVERY path under /admin -- "the domain IS the
// admin surface" -- and that normalisation runs before the per-route gates.
// /u/ was explicitly lifted above it so recipients can unsubscribe without the
// owner's password. /run/ was not, so on farewatch.ryanxu.dev the RUN_TOKEN
// gate was unreachable: a correct token returned the 23KB admin page with
// HTTP 200 and never ran the job, and a wrong one returned the admin Basic
// challenge. Both look like "the token is wrong", which is what made this
// cost an evening to find.
const ADMIN_HOST = "https://admin.farewatch.ryanxu.dev";
const basic = (pw: string) => ({ Authorization: `Basic ${btoa(`admin:${pw}`)}` });

let env: unknown;

beforeEach(() => {
  env = createTestEnv().env;
  const net = stubNetwork({});
  vi.stubGlobal("fetch", vi.fn(net.fetchImpl));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("routing on the admin custom domain", () => {
  it("runs the job for /run/* with a correct token instead of serving the admin page", async () => {
    const res = await worker.fetch(new Request(`${ADMIN_HOST}/run/test-email?token=token`), env as never);
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(body).not.toContain("Farewatch Admin");
    expect(body).toContain("sent");
  });

  // The endpoint used to send all five previews on every bare call, so
  // checking one layout change cost five emails. The noisy option should be
  // the deliberate one.
  it("sends exactly one preview on a bare call", async () => {
    const res = await worker.fetch(new Request(`${ADMIN_HOST}/run/test-email?token=token`), env as never);
    const body = await res.text();

    expect(res.status).toBe(200);
    expect(body).toMatch(/^sent 1: /);
  });

  it("sends the whole set only when asked", async () => {
    const res = await worker.fetch(new Request(`${ADMIN_HOST}/run/test-email?token=token&all=1`), env as never);
    expect(await res.text()).toMatch(/^sent 5: /);
  });

  it("still sends a single named shape with only=", async () => {
    const res = await worker.fetch(new Request(`${ADMIN_HOST}/run/test-email?token=token&only=3`), env as never);
    const body = await res.text();

    expect(body).toMatch(/^sent 1: /);
    expect(body).toContain("no flights");
  });

  it("answers a bad /run/* token from the token gate, not the admin challenge", async () => {
    const res = await worker.fetch(new Request(`${ADMIN_HOST}/run/test-email?token=wrong`), env as never);

    expect(res.status).toBe(401);
    // The admin gate is what sets this header. Its presence means /run/ was
    // swallowed by the admin branch again.
    expect(res.headers.get("WWW-Authenticate")).toBeNull();
  });

  it("does not let a /run/* token reach anything under /admin", async () => {
    const res = await worker.fetch(new Request(`${ADMIN_HOST}/api/watches?token=token`), env as never);
    // 401 JSON now, not a Basic challenge: a run token must not open /admin,
    // and no admin response summons the browser dialog any more.
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toBeNull();
  });

  it("still requires the admin password for the admin page itself", async () => {
    const bare = await worker.fetch(new Request(`${ADMIN_HOST}/`), env as never);
    // A person gets the login page rather than a dialog.
    expect(bare.status).toBe(302);
    expect(bare.headers.get("Location")).toBe("/admin/login");

    const authed = await worker.fetch(new Request(`${ADMIN_HOST}/`, { headers: basic("pw") }), env as never);
    expect(authed.status).toBe(200);
    expect(await authed.text()).toContain("Farewatch Admin");
  });

  it("keeps the unsubscribe route public, as it already was", async () => {
    const res = await worker.fetch(new Request(`${ADMIN_HOST}/u/${"0".repeat(32)}`), env as never);
    expect(res.headers.get("WWW-Authenticate")).toBeNull();
    expect(res.status).toBe(404);
  });
});
