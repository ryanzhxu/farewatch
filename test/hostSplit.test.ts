import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createTestEnv, insertWatch, stubNetwork, type TestDb } from "./fakeD1";
import { MAX_PUBLIC_DESTINATIONS, MAX_WATCHES_PER_EMAIL } from "../src/public/submit";
import worker from "../src/index";
import { pendingRequests, approveRequest, MAX_REQUEST_CALLS_PER_SWEEP } from "../src/lib/requests";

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
    const res = await worker.fetch(new Request(`${PUBLIC}/?design=b`), env as never);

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
    const res = await worker.fetch(new Request(`${PUBLIC}/?design=b`), env as never);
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
    const html = await (await worker.fetch(new Request(`${PUBLIC}/?design=b`), env as never)).text();
    expect(html).toContain('"/api/airports');
    expect(html).not.toContain("/admin/api/airports");
  });
});


describe("form details", () => {
  it("prompts from the first character, not the second", async () => {
    const html = await (await worker.fetch(new Request(`${PUBLIC}/?design=b`), env as never)).text();
    expect(html).not.toContain("q.length < 2");
    expect(html).toContain("q.length < 1");
  });

  it("says what unit the trip length is in", async () => {
    const html = await (await worker.fetch(new Request(`${PUBLIC}/?design=b`), env as never)).text();
    expect(html).toMatch(/Trip length[^<]*nights/i);
  });

  // "0 nights" and "1 night" beside "2 nights" read as inconsistent typos
  // rather than as a deliberate scale.
  it("offers give-or-take as a consistent scale", async () => {
    const html = await (await worker.fetch(new Request(`${PUBLIC}/?design=b`), env as never)).text();
    expect(html).toContain("Exact dates");
    expect(html).toContain("± 1 night");
    expect(html).toContain("± 3 nights");
  });

  // Trimmed from ±7 on 2026-12-12: the wider range let one subscriber's
  // worst case eat a third of the daily budget.
  it("does not offer more than ± 3 nights", async () => {
    const html = await (await worker.fetch(new Request(`${PUBLIC}/?design=b`), env as never)).text();
    expect(html).not.toContain("± 4 nights");
  });

  // Asserting the source contains "127397" passed on the COMMENT explaining
  // the offset, not on the arithmetic. This pulls the function out of the
  // page and runs it, so only working code satisfies it.
  it("turns a country code into a flag", async () => {
    const html = await (await worker.fetch(new Request(`${PUBLIC}/?design=b`), env as never)).text();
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

// A public visitor gets a tighter window than the owner. This is a product
// limit, not a budget one: 90 days is still a single calendar chunk, so the
// worst case costs the same 15 checks either way.
describe("the public window limit", () => {
  const ask = (departEnd: string) => JSON.stringify({
    email: "p@example.com", origin: "YVR", destinations: ["YYZ"],
    departStart: "2027-05-01", departEnd,
    returnStart: "2027-05-08", returnEnd: "2027-09-30",
    maxPriceCad: 900, tripLengthMin: 5, tripLengthMax: 9,
  });
  const post = (b: string, ip = "198.51.100.60") =>
    worker.fetch(new Request(`${PUBLIC}/api/requests`, {
      method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip }, body: b,
    }), env as never);

  it("accepts a window inside 90 days", async () => {
    expect((await post(ask("2027-07-29"))).status).toBe(200);   // 90 days inclusive
  });

  it("refuses a longer window, in the visitor's own terms", async () => {
    const res = await post(ask("2027-09-30"));
    expect(res.status).toBe(400);
    const { error } = await res.json() as { error: string };
    expect(error).toMatch(/90 days/);
    expect(error).not.toMatch(/check|sweep|budget/i);   // never our accounting
  });

  it("clamps the form's own picker to the same 90 days", async () => {
    const html = await (await worker.fetch(new Request(`${PUBLIC}/?design=b`), env as never)).text();
    expect(html).toMatch(/MAX_WINDOW_DAYS\s*=\s*90/);
  });

  // The owner is not a visitor. Creating a watch through the admin surface
  // must not inherit the public form's scope limit.
  it("does not apply the limit to the owner's own admin surface", async () => {
    const res = await worker.fetch(new Request(`${ADMIN}/admin/api/watches`, {
      method: "POST",
      headers: { Authorization: `Basic ${btoa("admin:pw")}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Owner long window", origin: "YVR", destinationType: "cities",
        destinations: ["YYZ"], departStart: "2027-05-01", departEnd: "2027-10-26",
        returnStart: "2027-05-08", returnEnd: "2027-11-10",
        maxPriceCad: 900, priorityWeight: 1, tripLengthMin: 7, tripLengthMax: 7,
      }),
    }), env as never);

    expect([200, 201]).toContain(res.status);
  });
});

// Each destination multiplies the sweep cost, and the form only ever sends
// one -- so a longer array means a direct POST, not the picker.
describe("the public destination limit", () => {
  // Exact length (one length x N destinations), so the destination count is
  // what's under test here, not the cost ceiling.
  const ask = (destinations: string[]) => JSON.stringify({
    email: "d@example.com", origin: "YVR", destinations,
    departStart: "2027-05-01", departEnd: "2027-05-08",
    returnStart: "2027-05-08", returnEnd: "2027-05-16",
    maxPriceCad: 900, tripLengthMin: 7, tripLengthMax: 7,
  });
  const post = (b: string, ip = "198.51.100.61") =>
    worker.fetch(new Request(`${PUBLIC}/api/requests`, {
      method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip }, body: b,
    }), env as never);

  it(`accepts up to ${MAX_PUBLIC_DESTINATIONS} destinations`, async () => {
    expect((await post(ask(["YYZ", "YUL"]))).status).toBe(200);
  });

  it(`refuses more than ${MAX_PUBLIC_DESTINATIONS} destinations`, async () => {
    const res = await post(ask(["YYZ", "YUL", "YOW"]));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toMatch(/destinations/i);
    expect((db.sqlite.prepare("SELECT COUNT(*) n FROM requests").get() as { n: number }).n).toBe(0);
  });

  it("does not apply the limit to the owner's own admin surface", async () => {
    const res = await worker.fetch(new Request(`${ADMIN}/admin/api/watches`, {
      method: "POST",
      headers: { Authorization: `Basic ${btoa("admin:pw")}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Owner multi-city", origin: "YVR", destinationType: "cities",
        destinations: ["YYZ", "YUL", "YOW"], departStart: "2027-05-01", departEnd: "2027-05-08",
        returnStart: "2027-05-08", returnEnd: "2027-05-16",
        maxPriceCad: 900, priorityWeight: 1, tripLengthMin: 7, tripLengthMax: 7,
      }),
    }), env as never);

    expect([200, 201]).toContain(res.status);
  });
});

// Without this a single visitor could consume the shared budget many times
// over -- the thing the whole quota exercise was trying to prevent.
describe("the per-email watch limit", () => {
  const ask = (email: string) => JSON.stringify({
    email, origin: "YVR", destinations: ["YYZ"],
    departStart: "2027-05-01", departEnd: "2027-05-08",
    returnStart: "2027-05-08", returnEnd: "2027-05-16",
    maxPriceCad: 900, tripLengthMin: 5, tripLengthMax: 9,
  });
  const post = (b: string, ip = "198.51.100.62") =>
    worker.fetch(new Request(`${PUBLIC}/api/requests`, {
      method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip }, body: b,
    }), env as never);

  it(`allows up to ${MAX_WATCHES_PER_EMAIL} live watches for one address`, async () => {
    insertWatch(db, { id: "w1", recipient_email: "e@example.com" });
    const res = await post(ask("e@example.com"));
    expect(res.status).toBe(200);
  });

  it(`refuses a request once an address already has ${MAX_WATCHES_PER_EMAIL} watches`, async () => {
    insertWatch(db, { id: "w1", recipient_email: "e@example.com" });
    insertWatch(db, { id: "w2", recipient_email: "e@example.com" });

    const res = await post(ask("e@example.com"));
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toMatch(/already has/i);
    expect((db.sqlite.prepare("SELECT COUNT(*) n FROM requests").get() as { n: number }).n).toBe(0);
  });

  it("counts a still-pending request toward the same limit", async () => {
    insertWatch(db, { id: "w1", recipient_email: "f@example.com" });
    expect((await post(ask("f@example.com"), "198.51.100.63")).status).toBe(200);

    const res = await post(ask("f@example.com"), "198.51.100.64");
    expect(res.status).toBe(400);
  });

  it("matches the address regardless of case or surrounding whitespace", async () => {
    insertWatch(db, { id: "w1", recipient_email: "mixed@example.com" });
    insertWatch(db, { id: "w2", recipient_email: "mixed@example.com" });

    const res = await post(ask("  Mixed@Example.com  "));
    expect(res.status).toBe(400);
  });

  it("does not count a rejected request toward the limit", async () => {
    await post(ask("g@example.com"), "198.51.100.65");
    const [pending] = await pendingRequests(env);
    db.sqlite.prepare("UPDATE requests SET status = 'rejected' WHERE id = ?").run(pending.id);

    const res = await post(ask("g@example.com"), "198.51.100.66");
    expect(res.status).toBe(200);
  });

  it("keeps separate limits per address", async () => {
    insertWatch(db, { id: "w1", recipient_email: "h1@example.com" });
    insertWatch(db, { id: "w2", recipient_email: "h1@example.com" });

    const res = await post(ask("h2@example.com"), "198.51.100.67");
    expect(res.status).toBe(200);
  });
});

// The only record of what a REFUSED submission looked like -- `requests`
// only remembers the ones that made it through. This is what lets a limit
// get tuned against real visitors instead of guesses.
describe("submission metrics", () => {
  const ask = (over: Record<string, unknown> = {}) => JSON.stringify({
    email: "m@example.com", origin: "YVR", destinations: ["YYZ"],
    departStart: "2027-05-01", departEnd: "2027-05-08",
    returnStart: "2027-05-08", returnEnd: "2027-05-16",
    maxPriceCad: 900, tripLengthMin: 7, tripLengthMax: 7,
    ...over,
  });
  const post = (b: string, ip = "198.51.100.80") =>
    worker.fetch(new Request(`${PUBLIC}/api/requests`, {
      method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip }, body: b,
    }), env as never);
  const metrics = () => db.sqlite.prepare("SELECT * FROM request_metrics ORDER BY id").all() as Record<string, unknown>[];

  it("logs an accepted submission with its shape but no email", async () => {
    await post(ask());
    const [row] = metrics();

    expect(row.outcome).toBe("accepted");
    expect(row.reject_reason).toBeNull();
    expect(row.origin).toBe("YVR");
    expect(row.destination_count).toBe(1);
    expect(row.window_days).toBe(8);
    expect(row.calls_per_sweep).toBeGreaterThan(0);
    expect(JSON.stringify(row)).not.toContain("m@example.com");
  });

  it("logs a rejected submission with the reason and no email", async () => {
    await post(ask({ email: "nope" }));
    const [row] = metrics();

    expect(row.outcome).toBe("rejected");
    expect(row.reject_reason).toMatch(/email/i);
    expect(JSON.stringify(row)).not.toContain("m@example.com");
  });

  it("logs the cost ceiling rejection with the computed cost", async () => {
    await post(ask({ tripLengthMin: null, tripLengthMax: null, departEnd: "2027-05-31" }));
    const [row] = metrics();

    expect(row.outcome).toBe("rejected");
    expect(row.calls_per_sweep as number).toBeGreaterThan(MAX_REQUEST_CALLS_PER_SWEEP);
  });

  it("logs a rate-limited attempt even with no parsed body", async () => {
    for (let i = 0; i < 5; i++) await post(ask({ email: `r${i}@example.com` }), "198.51.100.81");
    await post(ask(), "198.51.100.81");

    const rows = metrics();
    expect(rows.at(-1)!.reject_reason).toBe("rate_limited");
  });
});

describe("landing motion", () => {
  it("staggers the form in", async () => {
    const html = await (await worker.fetch(new Request(`${PUBLIC}/?design=b`), env as never)).text();
    expect(html).toContain("@keyframes rise");
    expect(html).toMatch(/animation-delay/);
  });

  // Motion sickness and vestibular disorders are real, and the browser
  // already carries the answer.
  it("honours prefers-reduced-motion", async () => {
    const html = await (await worker.fetch(new Request(`${PUBLIC}/?design=b`), env as never)).text();
    expect(html).toContain("prefers-reduced-motion: reduce");
    const block = html.slice(html.indexOf("prefers-reduced-motion"));
    expect(block.slice(0, 220)).toMatch(/animation:\s*none/);
  });

  // The hidden state lives in the keyframe, not in a base rule. If animations
  // are unsupported or blocked, the form must render visible rather than
  // staying at opacity 0 forever.
  it("never leaves the form invisible when animation does not run", async () => {
    const html = await (await worker.fetch(new Request(`${PUBLIC}/?design=b`), env as never)).text();
    // Comments stripped first: the prose explaining this very rule contains
    // the words "form" and "opacity 0", and matched itself.
    const css = html
      .slice(html.indexOf("<style>"), html.indexOf("</style>"))
      .replace(/\/\*[\s\S]*?\*\//g, "");

    expect(css).not.toMatch(/form\s*>?\s*[^{]*\{[^}]*opacity:\s*0/);
    // The hidden state must come from the keyframe instead.
    expect(css).toMatch(/@keyframes rise\s*\{\s*from\s*\{[^}]*opacity:\s*0/);
  });
});

// Design S-B, chosen 2026-12-07. The form is long enough that a reset one
// looks exactly like one that never sent.
describe("what the form says after Request is pressed", () => {
  const page = () =>
    worker.fetch(new Request(`${PUBLIC}/?design=b`), env as never).then((r) => r.text());

  it("carries a confirmation panel, hidden until it is needed", async () => {
    const html = await page();
    expect(html).toMatch(/<div[^>]*id="confirm"[^>]*hidden/);
    expect(html).toContain('id="again"');
  });

  // `form { display: flex }` is an author rule and beats the UA stylesheet's
  // [hidden] { display: none }, so setting .hidden on the form did nothing and
  // the confirmation appeared UNDER a form that was still there.
  it("can actually hide the form it replaces", async () => {
    const html = await page();
    const css = html.slice(html.indexOf("<style>"), html.indexOf("</style>"))
      .replace(/\/\*[\s\S]*?\*\//g, "");
    expect(css).toMatch(/\[hidden\][^{]*\{[^}]*display:\s*none\s*!important/);
  });

  it("promises an email only on approval", async () => {
    const html = await page();
    expect(html).toContain("You'll get an email once this search is approved.");
    // The old copy promised one "either way", which is no longer true: a
    // rejected request is never written about.
    expect(html).not.toMatch(/either way/i);
    expect(html).not.toMatch(/in the queue/i);
  });

  // Run for real rather than matched as text: the panel is worthless if it
  // reads the search back wrongly.
  it("reads a return search back in the visitor's own terms", async () => {
    const rows = (await summaryRows())({
      origin: "YVR", destination: "YYZ", departStart: "2027-03-01",
      departEnd: "2027-05-29", tripType: "return", len: 14, flex: 3, cap: 900,
      currency: "EUR",
    });

    expect(rows).toContainEqual(["Route", "YVR → YYZ"]);
    expect(rows).toContainEqual(["Trip", "14 nights, ± 3"]);
    // The code, not a symbol: four of the eight currencies share "$", so the
    // panel has to say which one it read back.
    expect(rows).toContainEqual(["Tell me under", "900 EUR"]);
  });

  it("says nothing about trip length on a one-way", async () => {
    const rows = (await summaryRows())({
      origin: "YVR", destination: "YYZ", departStart: "2027-03-01",
      departEnd: "2027-05-29", tripType: "one_way", len: 14, flex: 3, cap: 900,
    });

    expect(rows.map((r) => r[0])).not.toContain("Trip");
    expect(rows).toContainEqual(["Route", "YVR → YYZ"]);
  });

  it("drops the give-or-take when the dates are exact", async () => {
    const rows = (await summaryRows())({
      origin: "YVR", destination: "YYZ", departStart: "2027-03-01",
      departEnd: "2027-05-29", tripType: "return", len: 14, flex: 0, cap: 900,
    });

    expect(rows).toContainEqual(["Trip", "14 nights"]);
  });

  async function summaryRows(): Promise<(s: Record<string, unknown>) => [string, string][]> {
    const html = await page();
    const js = html.slice(html.indexOf("<script>") + 8, html.lastIndexOf("</script>"));
    const start = js.indexOf("function summaryRows");
    const body = js.slice(start, js.indexOf("\n}", start) + 2);
    return new Function(`${body}; return summaryRows;`)() as never;
  }
});

// The page someone reads before deciding whether to hand over an address, and
// the only page a subscriber can still find months later.
describe("the privacy page", () => {
  it("is served on the public host", async () => {
    const res = await worker.fetch(new Request(`${PUBLIC}/privacy`), env as never);

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/html");
    expect(await res.text()).toMatch(/What we keep/i);
  });

  it("says the four things it exists to say", async () => {
    const html = await (await worker.fetch(new Request(`${PUBLIC}/privacy`), env as never)).text();

    expect(html).toContain("Your email address");
    expect(html).toMatch(/until you unsubscribe/i);
    expect(html).toMatch(/one year/i);
    expect(html).toMatch(/no way to undo/i);
  });

  // Chosen 2026-12-07: providers are described by role, never by name. A test
  // because the names are the kind of detail that gets helpfully added back.
  it("never names a vendor", async () => {
    const html = await (await worker.fetch(new Request(`${PUBLIC}/privacy`), env as never)).text();
    expect(html).not.toMatch(/SerpApi|Resend|Cloudflare/i);
  });

  it("is linked from the form, where the address is actually given up", async () => {
    const html = await (await worker.fetch(new Request(`${PUBLIC}/?design=b`), env as never)).text();
    expect(html).toContain('href="/privacy"');
  });

  // The type-ahead taught this once already: a public page behind the admin
  // gate looks fine in a test that only reads the body.
  it("demands no password and redirects nowhere", async () => {
    const res = await worker.fetch(new Request(`${PUBLIC}/privacy`), env as never);

    expect(res.status).not.toBe(302);
    expect(res.status).not.toBe(401);
    expect(res.headers.get("Location")).toBeNull();
  });
});

describe("one-way submissions", () => {
  const post = (b: string, ip = "198.51.100.70") =>
    worker.fetch(new Request(`${PUBLIC}/api/requests`, {
      method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip }, body: b,
    }), env as never);

  // The highlight used to be painted on whichever button was active, so it
  // vanished from one and reappeared on the other with nothing in between.
  describe("the trip-type control", () => {
    const styles = async () => {
      const html = await (await worker.fetch(new Request(`${PUBLIC}/?design=b`), env as never)).text();
      // Comments stripped: the prose explaining a rule matches the rule.
      return html.slice(html.indexOf("<style>"), html.indexOf("</style>"))
        .replace(/\/\*[\s\S]*?\*\//g, "");
    };

    it("slides a thumb between the two options", async () => {
      const css = await styles();
      expect(css).toMatch(/\.thumb[^{]*\{[^}]*transition:[^}]*transform/);
      expect(css).toMatch(/\.thumb[^{]*\{[^}]*position:\s*absolute/);
    });

    it("no longer repaints the button itself", async () => {
      const css = await styles();
      expect(css).not.toMatch(/\.seg\.on\s*\{[^}]*background:\s*var\(--ink\)/);
    });

    it("eases the trip-length row away instead of cutting it", async () => {
      const html = await (await worker.fetch(new Request(`${PUBLIC}/?design=b`), env as never)).text();
      const js = html.slice(html.indexOf("<script>"), html.lastIndexOf("</script>"))
        .replace(/\/\/[^\n]*/g, "");
      expect(js).not.toMatch(/lengthRow[^\n]*style\.display/);

      const css = await styles();
      expect(css).toMatch(/transition:[^}]*max-height/);
    });

    it("holds still for anyone who asked for less motion", async () => {
      const css = await styles();
      const block = css.slice(css.indexOf("prefers-reduced-motion"));
      expect(block).toMatch(/transition:\s*none/);
    });
  });

  it("offers the choice on the form", async () => {
    const html = await (await worker.fetch(new Request(`${PUBLIC}/?design=b`), env as never)).text();
    expect(html).toContain('id="segOneWay"');
    expect(html).toContain('id="segReturn"');
  });

  it("accepts a one-way with no trip length", async () => {
    const res = await post(JSON.stringify({
      email: "ow@example.com", origin: "YVR", destinations: ["YYZ"],
      departStart: "2027-05-01", departEnd: "2027-07-29",
      returnStart: "2027-05-01", returnEnd: "2027-07-29",
      maxPriceCad: 900, tripType: "one_way", tripLengthMin: null, tripLengthMax: null,
    }));
    expect(res.status).toBe(200);
  });

  // The headline finding: a whole 90-day one-way window is ONE call, where
  // the same window as a return costs one per trip length.
  it("quotes a one-way as cheaper than the same window as a return", async () => {
    await post(JSON.stringify({
      email: "ow@example.com", origin: "YVR", destinations: ["YYZ"],
      departStart: "2027-05-01", departEnd: "2027-07-29",
      returnStart: "2027-05-01", returnEnd: "2027-07-29",
      maxPriceCad: 900, tripType: "one_way",
    }));
    await post(JSON.stringify({
      email: "rt@example.com", origin: "YVR", destinations: ["YYZ"],
      departStart: "2027-05-01", departEnd: "2027-07-29",
      returnStart: "2027-05-08", returnEnd: "2027-08-10",
      maxPriceCad: 900, tripType: "return", tripLengthMin: 5, tripLengthMax: 9,
    }), "198.51.100.71");

    const queued = await pendingRequests(env);
    const ow = queued.find((r) => r.email === "ow@example.com")!;
    const rt = queued.find((r) => r.email === "rt@example.com")!;

    expect(ow.callsPerSweep).toBe(1);
    expect(ow.callsPerSweep).toBeLessThan(rt.callsPerSweep);
  });

  it("carries the trip type onto the approved watch", async () => {
    await post(JSON.stringify({
      email: "ow@example.com", origin: "YVR", destinations: ["YYZ"],
      departStart: "2027-05-01", departEnd: "2027-07-29",
      returnStart: "2027-05-01", returnEnd: "2027-07-29",
      maxPriceCad: 900, tripType: "one_way",
    }));
    const [q] = await pendingRequests(env);
    await approveRequest(env, q.id);

    const row = db.sqlite.prepare("SELECT trip_type FROM watches").get() as { trip_type: string };
    expect(row.trip_type).toBe("one_way");
  });
});
