import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createTestEnv, stubNetwork, type TestDb } from "./fakeD1";
import {
  createRequest, pendingRequests, approveRequest, rejectRequest, committedCallsPerSweep,
  MAX_REQUEST_CALLS_PER_SWEEP, callsPerSweepFor,
} from "../src/lib/requests";
import { listAllWatches, setWatchActive } from "../src/lib/watches";
import worker from "../src/index";
import { renderSubscribePage } from "../src/public/subscribePage";

let env: never;
let db: TestDb;

const ask = (over: Partial<Record<string, unknown>> = {}) => ({
  name: "Priya N.", email: "priya@example.com", origin: "YVR",
  destinations: ["YYZ"], departStart: "2027-04-01", departEnd: "2027-06-30",
  returnStart: "2027-04-10", returnEnd: "2027-07-10", maxPriceCad: 1100,
  ...over,
}) as never;

beforeEach(() => {
  const made = createTestEnv();
  env = made.env as never;
  db = made.db;
});
afterEach(() => vi.unstubAllGlobals());

describe("requests queue", () => {
  it("records an incoming request as pending and costing nothing yet", async () => {
    await createRequest(env, ask());
    const pending = await pendingRequests(env);

    expect(pending).toHaveLength(1);
    expect(pending[0].status).toBe("pending");
    // The whole point of a separate table: an unapproved ask reserves no
    // budget and creates no watch.
    expect(await listAllWatches(env)).toHaveLength(0);
  });

  it("quotes what a request would cost per sweep before anyone approves it", async () => {
    await createRequest(env, ask());
    const [one] = await pendingRequests(env);

    expect(one.callsPerSweep).toBeGreaterThan(0);
  });

  it("quotes more for a request naming more destinations", async () => {
    await createRequest(env, ask({ destinations: ["YYZ"] }));
    await createRequest(env, ask({ email: "b@example.com", destinations: ["YYZ", "YUL", "YOW", "YHZ"] }));
    const [small, big] = (await pendingRequests(env)).sort((a, b) => a.callsPerSweep - b.callsPerSweep);

    expect(big.callsPerSweep).toBeGreaterThan(small.callsPerSweep);
  });

  it("turns an approved request into a real watch for that person", async () => {
    await createRequest(env, ask());
    const [one] = await pendingRequests(env);

    const watchId = await approveRequest(env, one.id);
    const watches = await listAllWatches(env);

    expect(watchId).toBeTruthy();
    expect(watches).toHaveLength(1);
    expect(watches[0].recipientEmail).toBe("priya@example.com");
    expect(await pendingRequests(env)).toHaveLength(0);
  });

  // Approving twice would silently create a second watch and double the cost.
  it("refuses to approve the same request twice", async () => {
    await createRequest(env, ask());
    const [one] = await pendingRequests(env);
    await approveRequest(env, one.id);

    // Asserting only "it threw" passed even when the guard was removed, because
    // reading .name off an undefined request throws a TypeError too. Pin the
    // message so only the intended refusal counts.
    await expect(approveRequest(env, one.id)).rejects.toThrow(/not pending/);
    expect(await listAllWatches(env)).toHaveLength(1);
  });

  it("keeps a rejected request as a record rather than deleting it", async () => {
    await createRequest(env, ask());
    const [one] = await pendingRequests(env);

    await rejectRequest(env, one.id);

    expect(await pendingRequests(env)).toHaveLength(0);
    expect(await listAllWatches(env)).toHaveLength(0);
    const row = db.sqlite.prepare("SELECT status, decided_at FROM requests WHERE id = ?").get(one.id) as
      { status: string; decided_at: string | null };
    expect(row.status).toBe("rejected");
    expect(row.decided_at).toBeTruthy();
  });

  // A paused watch spends nothing. Counting it as committed would make the
  // budget look fuller than it is and push a reviewer to reject something
  // they could actually afford.
  it("does not count a paused watch as committed capacity", async () => {
    await createRequest(env, ask());
    const [one] = await pendingRequests(env);
    const watchId = await approveRequest(env, one.id);
    expect(await committedCallsPerSweep(env)).toBeGreaterThan(0);

    await setWatchActive(env, watchId, false);

    expect(await committedCallsPerSweep(env)).toBe(0);
  });

  // The capacity bar in the design needs this: what the ACTIVE watches
  // already commit, so the reviewer can see whether an approval fits.
  it("reports what active watches already commit per sweep", async () => {
    expect(await committedCallsPerSweep(env)).toBe(0);

    await createRequest(env, ask());
    const [one] = await pendingRequests(env);
    const quoted = one.callsPerSweep;
    await approveRequest(env, one.id);

    expect(await committedCallsPerSweep(env)).toBe(quoted);
  });
});

// The queue ships as an HTTP surface, so the contract the page consumes is
// what has to hold -- not just the library functions underneath it.
describe("requests queue over the admin API", () => {
  const ADMIN = "https://admin.farewatch.ryanxu.dev";
  const auth = { Authorization: `Basic ${btoa("admin:pw")}` };

  it("serves pending requests with capacity figures", async () => {
    await createRequest(env, ask());
    const res = await worker.fetch(new Request(`${ADMIN}/api/requests`, { headers: auth }), env as never);
    const body = await res.json() as never;

    expect(res.status).toBe(200);
    expect(body.requests).toHaveLength(1);
    expect(body.capacity.perTick).toBeGreaterThan(0);
    expect(body.capacity.pendingTotal).toBe(body.requests[0].callsPerSweep);
  });

  it("requires the admin password", async () => {
    const res = await worker.fetch(new Request(`${ADMIN}/api/requests`), env as never);
    expect(res.status).toBe(401);
  });

  it("approves over HTTP and creates the watch", async () => {
    // A stated trip length, not the default ask()'s wide-open window: that
    // one prices out around 100 calls/sweep once there is no length to
    // narrow it, which the capacity gate below now correctly refuses.
    await createRequest(env, ask({ tripLengthMin: 14, tripLengthMax: 14, returnStart: "2027-04-15", returnEnd: "2027-04-15" }));
    const [one] = await pendingRequests(env);
    const res = await worker.fetch(
      new Request(`${ADMIN}/api/requests/${one.id}/approve`, { method: "POST", headers: auth }), env as never);

    expect(res.status).toBe(200);
    expect(await listAllWatches(env)).toHaveLength(1);
  });

  it("answers 409 rather than 500 when a request is already decided", async () => {
    await createRequest(env, ask());
    const [one] = await pendingRequests(env);
    await approveRequest(env, one.id);

    const res = await worker.fetch(
      new Request(`${ADMIN}/api/requests/${one.id}/approve`, { method: "POST", headers: auth }), env as never);

    expect(res.status).toBe(409);
    expect(await listAllWatches(env)).toHaveLength(1);
  });

  // The default ask() has no stated trip length, which prices it around 100
  // calls/sweep -- used here deliberately, standing in for a fleet that is
  // already over budget before the reviewer ever opens the queue (the real
  // state of this project's own watches).
  it("refuses to approve a request that would push the fleet over the daily budget", async () => {
    await createRequest(env, ask());
    const [big] = await pendingRequests(env);
    await approveRequest(env, big.id);
    expect(await committedCallsPerSweep(env)).toBeGreaterThan(42);

    await createRequest(env, ask({
      email: "second@example.com", tripLengthMin: 14, tripLengthMax: 14, returnStart: "2027-04-15", returnEnd: "2027-04-15",
    }));
    const [small] = await pendingRequests(env);

    const res = await worker.fetch(
      new Request(`${ADMIN}/api/requests/${small.id}/approve`, { method: "POST", headers: auth }), env as never);

    expect(res.status).toBe(409);
    const body = await res.json() as { error: string };
    expect(body.error).toMatch(/calls\/day/);
    // Neither the attempt nor the earlier approval it refused to add to:
    // one watch from `big`, and `small` still sitting in the queue.
    expect(await listAllWatches(env)).toHaveLength(1);
    expect(await pendingRequests(env)).toHaveLength(1);
  });

  it("rejects over HTTP without creating a watch", async () => {
    await createRequest(env, ask());
    const [one] = await pendingRequests(env);
    const res = await worker.fetch(
      new Request(`${ADMIN}/api/requests/${one.id}/reject`, { method: "POST", headers: auth }), env as never);

    expect(res.status).toBe(200);
    expect(await listAllWatches(env)).toHaveLength(0);
    expect(await pendingRequests(env)).toHaveLength(0);
  });
});

// Wiring the subscribe form: it posts to the ADMIN endpoint for now, because
// a public one would start collecting strangers' names, emails and travel
// dates before a privacy policy exists.
describe("creating a request over the admin API", () => {
  const ADMIN = "https://admin.farewatch.ryanxu.dev";
  const auth = { Authorization: `Basic ${btoa("admin:pw")}`, "Content-Type": "application/json" };
  // Carries a trip length, because without one a three-month window costs
  // 100 checks a sweep and the ceiling refuses it -- which is the point.
  const body = (over: Record<string, unknown> = {}) => JSON.stringify({
    name: "Priya N.", email: "priya@example.com", origin: "YVR", destinations: ["YYZ"],
    departStart: "2027-04-01", departEnd: "2027-06-30",
    returnStart: "2027-04-10", returnEnd: "2027-07-10", maxPriceCad: 900,
    tripLengthMin: 12, tripLengthMax: 16, ...over,
  });

  const post = (b: string) =>
    worker.fetch(new Request(`${ADMIN}/api/requests`, { method: "POST", headers: auth, body: b }), env as never);

  it("accepts a well-formed request and queues it", async () => {
    const res = await post(body());
    expect(res.status).toBe(200);
    expect(await pendingRequests(env)).toHaveLength(1);
  });

  it("requires the admin password", async () => {
    const res = await worker.fetch(
      new Request(`${ADMIN}/api/requests`, { method: "POST", headers: { "Content-Type": "application/json" }, body: body() }),
      env as never);
    expect(res.status).toBe(401);
  });

  // Without validation the queue fills with rows that cannot become a watch,
  // and the failure only shows up at approval time.
  it("rejects a missing email", async () => {
    expect((await post(body({ email: "" }))).status).toBe(400);
    expect(await pendingRequests(env)).toHaveLength(0);
  });

  it("rejects an origin that is not an airport code", async () => {
    expect((await post(body({ origin: "Vancouver" }))).status).toBe(400);
  });

  it("rejects a departure window that ends before it starts", async () => {
    expect((await post(body({ departStart: "2027-06-30", departEnd: "2027-04-01" }))).status).toBe(400);
  });

  it("rejects a nonsense price", async () => {
    expect((await post(body({ maxPriceCad: 0 }))).status).toBe(400);
    expect((await post(body({ maxPriceCad: -5 }))).status).toBe(400);
  });

  it("rejects an empty destination list", async () => {
    expect((await post(body({ destinations: [] }))).status).toBe(400);
  });
});

// Option 3's backstop, with option 1 doing the real work. Measured before
// trip length existed: "Toronto in May, about a week" cost 39 calls/sweep --
// nearly twice the whole daily budget -- because the date windows admit every
// length from 1 to 39 days.
describe("cost ceiling on a request", () => {
  const ADMIN = "https://admin.farewatch.ryanxu.dev";
  const auth = { Authorization: `Basic ${btoa("admin:pw")}`, "Content-Type": "application/json" };
  const mayAboutAWeek = (over: Record<string, unknown> = {}) => JSON.stringify({
    name: "Priya N.", email: "priya@example.com", origin: "YVR", destinations: ["YYZ"],
    departStart: "2027-05-01", departEnd: "2027-05-31",
    returnStart: "2027-05-08", returnEnd: "2027-06-09", maxPriceCad: 900, ...over,
  });
  const post = (b: string) =>
    worker.fetch(new Request(`${ADMIN}/api/requests`, { method: "POST", headers: auth, body: b }), env as never);

  it("refuses an open-ended request that would cost more than the ceiling", async () => {
    const res = await post(mayAboutAWeek());
    expect(res.status).toBe(400);
    expect((await res.json() as { error: string }).error).toMatch(/narrow/i);
    expect(await pendingRequests(env)).toHaveLength(0);
  });

  // The same ask, with the trip length stated, is cheap enough to accept --
  // which is the entire point of adding the constraint rather than just
  // rejecting people.
  it("accepts the same request once the trip length is stated", async () => {
    const res = await post(mayAboutAWeek({ tripLengthMin: 5, tripLengthMax: 9 }));
    expect(res.status).toBe(200);

    const [queued] = await pendingRequests(env);
    expect(queued.callsPerSweep).toBeLessThanOrEqual(MAX_REQUEST_CALLS_PER_SWEEP);
    expect(queued.callsPerSweep).toBeLessThan(39);
  });

  it("carries the stated length through approval onto the watch", async () => {
    await post(mayAboutAWeek({ tripLengthMin: 5, tripLengthMax: 9 }));
    const [queued] = await pendingRequests(env);
    await approveRequest(env, queued.id);

    const row = db.sqlite.prepare("SELECT trip_length_min, trip_length_max FROM watches").get() as
      { trip_length_min: number; trip_length_max: number };
    expect(row).toEqual({ trip_length_min: 5, trip_length_max: 9 });
  });
});

// Binds the form's limits to the server's ceiling. If someone loosens a
// control without raising MAX_REQUEST_CALLS_PER_SWEEP, people would fill in a
// form the server then rejects -- which is exactly the experience the limits
// exist to prevent.
describe("the public form cannot produce a request the server refuses", () => {
  it("the worst selection the controls allow still fits the ceiling", () => {
    const html = renderSubscribePage();

    // Pulled from the page so the test breaks when the page changes.
    const maxFlex = Number(html.match(/MAX_GIVE_OR_TAKE\s*=\s*(\d+)/)?.[1]);
    const maxWindow = Number(html.match(/MAX_WINDOW_DAYS\s*=\s*(\d+)/)?.[1]);
    expect(maxFlex).toBeGreaterThan(0);
    expect(maxWindow).toBeGreaterThan(0);

    const worst = callsPerSweepFor({
      id: "worst", origin: "YVR", cities: [{ code: "YYZ", nearby: false }],
      departStart: "2027-05-01",
      // Inclusive span, matching what the page's clamp allows.
      departEnd: new Date(Date.UTC(2027, 4, 1) + (maxWindow - 1) * 86_400_000).toISOString().slice(0, 10),
      returnStart: "2027-05-08", returnEnd: "2028-06-09",
      maxPriceCad: 900, requireSaturdayArrival: false, medianThresholdPct: null,
      poolType: null, reportEverySearch: false,
      tripLengthMin: Math.max(1, 14 - maxFlex), tripLengthMax: 14 + maxFlex,
    } as never);

    expect(worst).toBeLessThanOrEqual(MAX_REQUEST_CALLS_PER_SWEEP);
  });

  // The test above reconstructs the worst case from the constants, so it
  // cannot see a bug in the clamp itself. This pins the arithmetic: the span
  // is INCLUSIVE, so the last selectable day is start + (span - 1). Adding
  // the full span makes the window 181 days, which splits into two calendar
  // chunks and silently doubles the cost.
  it("clamps the date picker to an inclusive window", () => {
    const js = renderSubscribePage();
    const clamp = js.slice(js.indexOf("function clampWindow"));
    expect(clamp.slice(0, clamp.indexOf("}") + 1)).toContain("(MAX_WINDOW_DAYS - 1)");
  });

  it("offers give-or-take as a bounded picker, not a free number", () => {
    const html = renderSubscribePage();
    expect(html).toContain('id="flex"');
    expect(html).toMatch(/<select[^>]*id="flex"/);
  });
});

// Approval is the only moment a subscriber hears from us before a fare drops,
// so it has to be the moment the email goes out -- not submission, which was
// the other candidate and would have promised something not yet true.
describe("the confirmation email", () => {
  it("goes to the requester when their request is approved", async () => {
    const sent: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(stubNetwork({ onResend: (b) => sent.push(b) }).fetchImpl));

    const id = await createRequest(env, {
      email: "priya@example.com", origin: "YVR", destinations: ["YYZ"],
      departStart: "2027-03-01", departEnd: "2027-05-29",
      returnStart: "2027-03-12", returnEnd: "2027-06-15",
      maxPriceCad: 900, tripLengthMin: 11, tripLengthMax: 17,
    });
    await approveRequest(env, id);

    expect(sent).toHaveLength(1);
    const mail = sent[0] as { to: string; subject: string; html: string };
    expect(mail.to).toBe("priya@example.com");
    expect(mail.subject).toContain("Now watching");
    expect(mail.html).toContain("Vancouver &rarr; Toronto");
  });

  // A watch that is live but whose owner was never told is worse than a
  // failed send we can see in the logs and retry by hand.
  it("still activates the watch when the send fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 500 })));

    const id = await createRequest(env, {
      email: "unreachable@example.com", origin: "YVR", destinations: ["YYZ"],
      departStart: "2027-03-01", departEnd: "2027-05-29",
      returnStart: "2027-03-12", returnEnd: "2027-06-15",
      maxPriceCad: 900, tripLengthMin: 11, tripLengthMax: 17,
    });
    await approveRequest(env, id);

    const row = db.sqlite.prepare("SELECT active FROM watches").get() as { active: number };
    expect(row.active).toBe(1);
  });
});
