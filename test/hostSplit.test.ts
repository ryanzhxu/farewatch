import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createTestEnv, insertWatch, stubNetwork, type TestDb } from "./fakeD1";
import worker from "../src/index";

const PUBLIC = "https://farewatch.ryanxu.dev";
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

  it("resolves unsubscribe links", async () => {
    const res = await worker.fetch(new Request(`${PUBLIC}/u/${"0".repeat(32)}`), env as never);
    expect(res.status).toBe(404);                   // dead token, but handled
    expect(res.headers.get("Location")).toBeNull();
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

// The picker calls this on every keystroke. It lived under /admin, which the
// split turned into a 404 on the public host -- so the autocomplete silently
// stopped working while the field still looked normal.
describe("public airport lookup", () => {
  it("answers the type-ahead without a password", async () => {
    const res = await worker.fetch(new Request(`${PUBLIC}/api/airports?q=vancouver`), env as never);
    const body = await res.json() as { airports: { iata: string }[] };

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("application/json");
    expect(body.airports.map((a) => a.iata)).toContain("YVR");
  });

  it("returns nothing for a blank query rather than the whole dataset", async () => {
    const res = await worker.fetch(new Request(`${PUBLIC}/api/airports?q=`), env as never);
    expect(((await res.json()) as { airports: unknown[] }).airports).toEqual([]);
  });
});

describe("the form itself", () => {
  it("asks for an email but not a name", async () => {
    const res = await worker.fetch(new Request(`${PUBLIC}/`), env as never);
    const html = await res.text();

    expect(html).toContain('id="email"');
    expect(html).not.toContain('id="who"');
  });

  it("accepts a submission with no name at all", async () => {
    const res = await worker.fetch(new Request(`${PUBLIC}/api/requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.44" },
      body: JSON.stringify({
        email: "nameless@example.com", origin: "YVR", destinations: ["YYZ"],
        departStart: "2027-05-01", departEnd: "2027-05-31",
        returnStart: "2027-05-08", returnEnd: "2027-06-09",
        maxPriceCad: 900, tripLengthMin: 5, tripLengthMax: 9,
      }),
    }), env as never);

    expect(res.status).toBe(200);
  });

  it("points the type-ahead at the public path", async () => {
    const html = await (await worker.fetch(new Request(`${PUBLIC}/`), env as never)).text();
    expect(html).toContain('"/api/airports');
    expect(html).not.toContain("/admin/api/airports");
  });
});


describe("form details", () => {
  it("prompts from the first character, not the second", async () => {
    const html = await (await worker.fetch(new Request(`${PUBLIC}/`), env as never)).text();
    expect(html).not.toContain("q.length < 2");
    expect(html).toContain("q.length < 1");
  });

  it("says what unit the trip length is in", async () => {
    const html = await (await worker.fetch(new Request(`${PUBLIC}/`), env as never)).text();
    expect(html).toMatch(/Trip length[^<]*nights/i);
  });

  // "0 nights" and "1 night" beside "2 nights" read as inconsistent typos
  // rather than as a deliberate scale.
  it("offers give-or-take as a consistent scale", async () => {
    const html = await (await worker.fetch(new Request(`${PUBLIC}/`), env as never)).text();
    expect(html).toContain("Exact dates");
    expect(html).toContain("± 1 night");
    expect(html).toContain("± 7 nights");
  });

  // Asserting the source contains "127397" passed on the COMMENT explaining
  // the offset, not on the arithmetic. This pulls the function out of the
  // page and runs it, so only working code satisfies it.
  it("turns a country code into a flag", async () => {
    const html = await (await worker.fetch(new Request(`${PUBLIC}/`), env as never)).text();
    const js = html.slice(html.indexOf("<script>") + 8, html.lastIndexOf("</script>"));
    const start = js.indexOf("function flagOf");
    const body = js.slice(start, js.indexOf("\n  }", start) + 4);
    const flagOf = new Function(`${body}; return flagOf;`)() as (cc: string) => string;

    expect(flagOf("US")).toBe("\u{1F1FA}\u{1F1F8}");
    expect(flagOf("HK")).toBe("\u{1F1ED}\u{1F1F0}");
    expect(flagOf("")).toBe("");
    expect(flagOf("XYZ")).toBe("");
  });

  it("returns the country on each airport result, so a flag can be drawn", async () => {
    const res = await worker.fetch(new Request(`${PUBLIC}/api/airports?q=jfk`), env as never);
    const { airports } = await res.json() as { airports: { iata: string; country: string }[] };

    expect(airports[0].iata).toBe("JFK");
    expect(airports[0].country).toBe("US");
  });
});
