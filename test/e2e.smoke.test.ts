import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createTestEnv, insertWatch, stubNetwork, type TestDb, TEST_OWNER_EMAIL } from "./fakeD1";
import worker from "../src/index";
import { runWatchesTick } from "../src/jobs/watchRunner";
import { CALLS_PER_ACCOUNT_PER_DAY, SERPAPI_ACCOUNT_COUNT } from "../src/config";

/**
 * End-to-end smoke tests: the whole Worker, over a real SQLite database with
 * the project's own migrations, exercising paths the way a request or a cron
 * actually reaches them.
 *
 * These are deliberately about LEAKS rather than logic -- the kind of bug that
 * every unit test passes through: mail reaching someone who unsubscribed, a
 * token from one watch acting on another, an admin surface answering without
 * a password, a tick spending past the daily cap. Each is cheap to write and
 * would be expensive to discover in production.
 */

const RECIPIENT = "friend@example.com";
const OTHER = "someone.else@example.com";
const TOKEN_A = "a".repeat(32);
const TOKEN_B = "b".repeat(32);

// Single-date windows keep these on the per-date-pair path deterministically:
// one combo direct versus one calendar query is a tie, and the planner breaks
// ties toward direct.
const fixedDates = {
  depart_start: "2027-03-01", depart_end: "2027-03-01",
  return_start: "2027-03-08", return_end: "2027-03-08",
};

const flights = (price: number) => ({
  best_flights: [{
    price,
    flights: [{ flight_number: "AC 1", departure_airport: { time: "2027-03-01 08:00" }, arrival_airport: { time: "2027-03-01 16:00" } }],
  }],
  price_insights: { price_level: "low" },
});

let db: TestDb;
let env: never;

beforeEach(() => {
  const made = createTestEnv();
  env = made.env as never;
  db = made.db;
});
afterEach(() => vi.unstubAllGlobals());

const req = (path: string, method = "GET", host = "farewatch.rxlab.workers.dev") =>
  new Request(`https://${host}${path}`, { method });

// Unsubscribe now ERASES rather than deactivates, so the row is gone rather
// than present-and-paused. undefined is the success case.
const watchRow = (id: string) =>
  db.sqlite.prepare("SELECT active, recipient_email FROM watches WHERE id = ?").get(id) as
    { active: number; recipient_email: string | null } | undefined;

// `stops` was parsed from SerpApi and silently discarded for months because
// nothing downstream asserted on it. This is the test that would have caught
// that, and it runs through the real runner rather than the renderer.
// The whole point: a route with no service must stop costing SerpApi calls.
describe("E2E · a dead route stops being searched", () => {
  const empty = () => ({ best_flights: [], other_flights: [], price_insights: {} });

  it("spends nothing on a route that has come back empty three times", async () => {
    insertWatch(db, { id: "w-dead", max_price_cad: 900, ...fixedDates });
    const net = stubNetwork({ flights: () => empty() });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    // Three ticks of nothing is the signature of a city pair nobody flies.
    await runWatchesTick(env as never);
    await runWatchesTick(env as never);
    await runWatchesTick(env as never);
    const spentWhileLearning = net.calls.length;
    expect(spentWhileLearning).toBeGreaterThan(0);

    await runWatchesTick(env as never);

    expect(net.calls.length).toBe(spentWhileLearning);
  });

  it("goes back to searching as soon as the route produces a flight", async () => {
    insertWatch(db, { id: "w-revive", max_price_cad: 900, ...fixedDates });
    let give = false;
    const net = stubNetwork({ flights: () => (give ? flights(400) : empty()) });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    for (let i = 0; i < 3; i++) await runWatchesTick(env as never);
    const dead = net.calls.length;
    await runWatchesTick(env as never);
    expect(net.calls.length).toBe(dead); // confirmed dead

    // A human fixes the route, or the airline restores it.
    db.sqlite.prepare("UPDATE route_health SET consecutive_empty = 0").run();
    give = true;
    await runWatchesTick(env as never);

    expect(net.calls.length).toBeGreaterThan(dead);
  });
});

describe("E2E · a deal email says whether the flight is direct", () => {
  const connecting = (price: number) => ({
    best_flights: [{
      price,
      total_duration: 750,
      layovers: [{ id: "YXE", duration: 415, name: "Saskatoon International Airport" }],
      flights: [
        { flight_number: "AC 1", departure_airport: { time: "2027-03-01 08:00" }, arrival_airport: { time: "2027-03-01 12:00" } },
        { flight_number: "AC 2", departure_airport: { time: "2027-03-01 19:00" }, arrival_airport: { time: "2027-03-01 23:30" } },
      ],
    }],
    price_insights: { price_level: "low" },
  });

  it("names the connection airport in a delivered alert", async () => {
    insertWatch(db, { id: "w-stop", recipient_email: RECIPIENT, unsubscribe_token: TOKEN_A, max_price_cad: 900, ...fixedDates });
    const net = stubNetwork({ flights: () => connecting(400) });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchesTick(env as never);

    const mail = (net.emails as { html: string }[])[0];
    expect(mail.html).toContain("1 stop &middot; Saskatoon");
    expect(mail.html).not.toContain("Nonstop");
  });

  it("says Nonstop when the itinerary has a single segment", async () => {
    insertWatch(db, { id: "w-direct", recipient_email: RECIPIENT, unsubscribe_token: TOKEN_A, max_price_cad: 900, ...fixedDates });
    const net = stubNetwork({ flights: () => flights(400) });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchesTick(env as never);

    const mail = (net.emails as { html: string }[])[0];
    expect(mail.html).toContain("Nonstop");
  });
});

describe("E2E · unsubscribing actually stops the mail", () => {
  it("mails the recipient, then never again once they unsubscribe", async () => {
    insertWatch(db, { id: "w-a", recipient_email: RECIPIENT, unsubscribe_token: TOKEN_A, max_price_cad: 900, ...fixedDates });
    const net = stubNetwork({ flights: () => flights(400) });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    // 1. A normal sweep reaches the friend.
    await runWatchesTick(env as never);
    const first = net.emails.map((e) => (e as { to: string }).to);
    expect(first).toContain(RECIPIENT);

    // 2. They open the link. GET must not act.
    const page = await worker.fetch(req(`/u/${TOKEN_A}`), env as never);
    expect(page.status).toBe(200);
    expect(watchRow("w-a").active).toBe(1);

    // 3. They confirm.
    const done = await worker.fetch(req(`/u/${TOKEN_A}`, "POST"), env as never);
    expect(done.status).toBe(200);
    // Erased, not paused: the row itself is gone.
    expect(watchRow("w-a")).toBeUndefined();

    // 4. The sweep must never reach them again. THIS is the leak that matters.
    net.emails.length = 0;
    await runWatchesTick(env as never);
    expect(net.emails.map((e) => (e as { to: string }).to)).not.toContain(RECIPIENT);
  });

  it("does not resurrect the address if the watch is later resumed", async () => {
    // Pausing alone would leave recipient_email in place, and resuming would
    // quietly start mailing someone who asked to be left alone.
    insertWatch(db, { id: "w-a", recipient_email: RECIPIENT, unsubscribe_token: TOKEN_A, max_price_cad: 900, ...fixedDates });
    const net = stubNetwork({ flights: () => flights(400) });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await worker.fetch(req(`/u/${TOKEN_A}`, "POST"), env as never);
    db.sqlite.prepare("UPDATE watches SET active = 1 WHERE id = 'w-a'").run();

    await runWatchesTick(env as never);
    const to = net.emails.map((e) => (e as { to: string }).to);
    expect(to).not.toContain(RECIPIENT);
    // Whatever was sent went to the owner, nobody else. The tick allocates
    // several calls, so the count is incidental -- the addresses are not.
    for (const addr of to) expect(addr).toBe(TEST_OWNER_EMAIL);
  });

  it("will not let one watch's token touch another watch", async () => {
    insertWatch(db, { id: "w-a", recipient_email: RECIPIENT, unsubscribe_token: TOKEN_A, ...fixedDates });
    insertWatch(db, { id: "w-b", recipient_email: OTHER, unsubscribe_token: TOKEN_B, ...fixedDates });

    await worker.fetch(req(`/u/${TOKEN_A}`, "POST"), env as never);

    expect(watchRow("w-a")).toBeUndefined();
    // One person's link must never reach another person's data.
    expect(watchRow("w-b")).toEqual({ active: 1, recipient_email: OTHER });
  });

  it("404s an unknown token instead of hinting that it almost matched", async () => {
    insertWatch(db, { id: "w-a", unsubscribe_token: TOKEN_A, ...fixedDates });
    for (const bogus of ["f".repeat(32), TOKEN_A.slice(0, 31), TOKEN_A + "c"]) {
      const res = await worker.fetch(req(`/u/${bogus}`, "POST"), env as never);
      expect(res.status).toBe(404);
    }
    expect(watchRow("w-a").active).toBe(1);
  });

  it("serves a real page on a dead link, not bare error text", async () => {
    // The recipient is a friend, not an operator. "not found" in Times New
    // Roman reads as a broken product.
    const res = await worker.fetch(req(`/u/${"f".repeat(32)}`), env as never);
    expect(res.status).toBe(404);
    expect(res.headers.get("Content-Type")).toContain("text/html");
    const body = await res.text();
    expect(body).toContain("This link isn't valid");
    // The W2 wordmark splits the name across two spans, so assert that rather
    // than the contiguous string -- it also proves the page is branded.
    expect(body).toContain('fare<span class="w">watch</span>');
  });
});

describe("E2E · what is reachable without a password", () => {
  const ADMIN_HOST = "admin.farewatch.ryanxu.dev";

  // "Closed" now means a redirect to the login page for a person, or 401 for
  // an API caller -- never a WWW-Authenticate, because that header is what
  // summons the browser dialog the login page replaces.
  it("closes every admin surface on the custom domain", async () => {
    for (const path of ["/", "/admin", "/api/watches", "/admin/api/watches", "/preview/subscribe", "/anything"]) {
      const res = await worker.fetch(req(path, "GET", ADMIN_HOST), env as never);
      expect([302, 401], `${path} should be gated`).toContain(res.status);
      expect(res.headers.get("WWW-Authenticate"), `${path} must not summon the browser dialog`).toBeNull();
      if (res.status === 302) expect(res.headers.get("Location")).toBe("/admin/login");
    }
  });

  it("closes the admin API on the workers.dev host too", async () => {
    for (const path of ["/admin", "/admin/api/watches", "/admin/api/airports?q=yvr"]) {
      const res = await worker.fetch(req(path), env as never);
      expect([302, 401], `${path} should be gated`).toContain(res.status);
      expect(res.headers.get("WWW-Authenticate")).toBeNull();
    }
  });

  it("leaves the unsubscribe route open on BOTH hostnames", async () => {
    // It has to be: the recipient is not the owner and has no password. Links
    // already delivered point at the old hostname, so that one must work too.
    insertWatch(db, { id: "w-a", unsubscribe_token: TOKEN_A, ...fixedDates });
    // farewatcher.ryanxu.dev is NOT a straggler from the rename: it is kept on
    // purpose so the unsubscribe links already sitting in clients' inboxes keep
    // resolving. The workers.dev host is the current one -- the old
    // cheap-flights-tracker.rxlab.workers.dev now 404s.
    for (const host of ["farewatch.ryanxu.dev", "farewatcher.ryanxu.dev", "farewatch.rxlab.workers.dev"]) {
      const res = await worker.fetch(req(`/u/${TOKEN_A}`, "GET", host), env as never);
      expect(res.status, `${host} should serve the unsubscribe page`).toBe(200);
    }
  });

  it("rejects a manual run endpoint without the run token", async () => {
    const res = await worker.fetch(req("/run/test-email"), env as never);
    expect(res.status).toBe(401);
  });
});

describe("E2E · a tick cannot overspend or cross-contaminate", () => {
  it("never spends more than the day's budget however many ticks run", async () => {
    insertWatch(db, { id: "w-a", recipient_email: RECIPIENT, unsubscribe_token: TOKEN_A, max_price_cad: 1, ...fixedDates });
    insertWatch(db, { id: "w-b", recipient_email: OTHER, unsubscribe_token: TOKEN_B, max_price_cad: 1, ...fixedDates });
    const net = stubNetwork({ flights: () => flights(9999), calendar: () => ({ prices: [] }) });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    // Far more ticks than a day actually has.
    for (let i = 0; i < 30; i++) await runWatchesTick(env as never);

    const cap = CALLS_PER_ACCOUNT_PER_DAY * SERPAPI_ACCOUNT_COUNT;
    const spent = (db.sqlite.prepare("SELECT COALESCE(SUM(calls_used),0) AS n FROM call_budget_accounts").get() as { n: number }).n;
    expect(spent).toBeLessThanOrEqual(cap);
    expect(net.calls.length).toBeLessThanOrEqual(cap);
  });

  it("sends each watch's deal only to its own recipient", async () => {
    // Two watches, two strangers, one tick. Nothing may cross.
    insertWatch(db, { id: "w-a", recipient_email: RECIPIENT, unsubscribe_token: TOKEN_A, max_price_cad: 900, ...fixedDates });
    insertWatch(db, {
      id: "w-b", recipient_email: OTHER, unsubscribe_token: TOKEN_B, max_price_cad: 900,
      destinations: JSON.stringify([{ code: "LHR", nearby: false }]), ...fixedDates,
    });
    const net = stubNetwork({ flights: () => flights(400) });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchesTick(env as never);

    for (const mail of net.emails as { to: string; html: string }[]) {
      const dest = mail.to === RECIPIENT ? "YYZ" : "LHR";
      const wrong = mail.to === RECIPIENT ? "LHR" : "YYZ";
      expect(mail.html).toContain(dest);
      expect(mail.html).not.toContain(wrong);
    }
  });

  it("never puts an unsubscribe link in an owner-facing email", async () => {
    // A watch with no recipient mails the owner, who manages it from the admin
    // page. A one-click link that silently pauses their own watch is a trap.
    insertWatch(db, { id: "w-own", recipient_email: null, unsubscribe_token: TOKEN_A, max_price_cad: 900, ...fixedDates });
    const net = stubNetwork({ flights: () => flights(400) });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchesTick(env as never);

    expect(net.emails.length).toBeGreaterThan(0);
    for (const mail of net.emails as { to: string; html: string }[]) {
      expect(mail.to).toBe(TEST_OWNER_EMAIL);
      expect(mail.html).not.toContain("Unsubscribe");
    }
  });
});

describe("E2E · one email, one path", () => {
  it("BCCs the owner on the client's deal email, byte for byte", async () => {
    // Not a second, owner-flavoured send: the same message, one Resend call.
    insertWatch(db, { id: "w-a", recipient_email: RECIPIENT, unsubscribe_token: TOKEN_A, max_price_cad: 900, ...fixedDates });
    const net = stubNetwork({ flights: () => flights(400) });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchesTick(env as never);

    const deals = (net.emails as { to: string; bcc?: string[]; html: string }[]).filter((m) => m.to === RECIPIENT);
    expect(deals.length).toBeGreaterThan(0);
    for (const m of deals) expect(m.bcc).toContain(TEST_OWNER_EMAIL);
    // No separate copy addressed TO the owner for the same watch.
    expect((net.emails as { to: string }[]).filter((m) => m.to === TEST_OWNER_EMAIL)).toHaveLength(0);
  });

  it("sends the status check to the owner alone, carrying the same reference", async () => {
    insertWatch(db, {
      id: "w-a", recipient_email: RECIPIENT, unsubscribe_token: TOKEN_A,
      max_price_cad: 1, report_every_search: 1, ...fixedDates,
    });
    const net = stubNetwork({ flights: () => flights(9999) });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchesTick(env as never);

    const mails = net.emails as { to: string; bcc?: string[]; html: string }[];
    expect(mails.length).toBeGreaterThan(0);
    for (const m of mails) {
      expect(m.to).toBe(TEST_OWNER_EMAIL);
      expect(m.bcc ?? []).not.toContain(RECIPIENT);
      expect(m.html).toMatch(/FW-[0-9A-F]{4}-[0-9A-F]{4}/); // same ref as a deal email
      // The only deliberate difference: the owner must not be handed a link
      // that silently unsubscribes their friend.
      expect(m.html).not.toContain("Unsubscribe");
    }
  });

  it("never lets a note body leak into the subject line", async () => {
    // Mobile shows ~35 characters. A 183-character subject arrives as
    // "Checked: YVR to YYZ — Screened 1 da…", which tells the reader nothing.
    insertWatch(db, {
      id: "w-a", recipient_email: RECIPIENT, unsubscribe_token: TOKEN_A,
      max_price_cad: 1, report_every_search: 1, ...fixedDates,
    });
    const net = stubNetwork({ flights: () => ({ best_flights: [] }) });
    vi.stubGlobal("fetch", vi.fn(net.fetchImpl));

    await runWatchesTick(env as never);

    for (const m of net.emails as { subject: string }[]) {
      expect(m.subject.length).toBeLessThanOrEqual(60);
      expect(m.subject).not.toContain("No flights found for");
    }
  });
});
