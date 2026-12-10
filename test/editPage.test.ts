import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createTestEnv, stubNetwork, type TestDb } from "./fakeD1";
import worker from "../src/index";
import { createRequest, approveRequest } from "../src/lib/requests";

const PUBLIC = "https://farewatch.ryanxu.dev";

let env: never;
let db: TestDb;
let token: string;
let code: string;

beforeEach(async () => {
  const made = createTestEnv();
  env = made.env as never;
  db = made.db;
  vi.stubGlobal("fetch", vi.fn(stubNetwork({}).fetchImpl));

  const id = await createRequest(env, {
    email: "priya@example.com", origin: "YVR", destinations: ["YYZ"],
    departStart: "2027-03-01", departEnd: "2027-05-29",
    returnStart: "2027-03-12", returnEnd: "2027-06-15",
    maxPriceCad: 900, tripLengthMin: 11, tripLengthMax: 17,
  });
  await approveRequest(env, id);
  token = (db.sqlite.prepare("SELECT unsubscribe_token t FROM watches").get() as { t: string }).t;
  code = (db.sqlite.prepare("SELECT passcode p FROM clients").get() as { p: string }).p;
});
afterEach(() => vi.unstubAllGlobals());

const get = (path: string) => worker.fetch(new Request(`${PUBLIC}${path}`), env as never);
const post = (path: string, body: Record<string, string>, ip = "198.51.100.5") =>
  worker.fetch(new Request(`${PUBLIC}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "CF-Connecting-IP": ip },
    body: new URLSearchParams(body).toString(),
  }), env as never);

const watchRow = () =>
  db.sqlite.prepare("SELECT depart_start, depart_end, max_price_cad, trip_length_min, trip_length_max FROM watches").get() as
    { depart_start: string; depart_end: string; max_price_cad: number; trip_length_min: number; trip_length_max: number };

describe("the gate", () => {
  it("asks for the code and nothing else", async () => {
    const res = await get(`/edit/${token}`);
    const html = await res.text();

    expect(res.status).toBe(200);
    expect(html).toMatch(/code/i);

    // Design X-A: following the link must reveal nothing. A mail scanner
    // fetches this, and so does anyone the URL leaks to.
    //
    // The token is removed from the haystack first. It is 32 random hex
    // characters and legitimately appears in the form's action, so it can
    // contain any short digit string by chance -- this failed on CI, and
    // only on CI, when a token happened to contain "900".
    const body = html.split(token).join("<token>");
    expect(body).not.toContain("priya@example.com");
    expect(body).not.toContain("YYZ");
    expect(body).not.toContain("2027-03-01");
    expect(body).not.toContain("900");
  });

  it("never prints the code it is asking for", async () => {
    const html = await (await get(`/edit/${token}`)).text();
    expect(html).not.toContain(code);
  });

  it("is a 404 for a token we never issued", async () => {
    expect((await get(`/edit/${"0".repeat(32)}`)).status).toBe(404);
  });

  it("changes nothing when merely followed", async () => {
    const before = watchRow();
    await get(`/edit/${token}`);
    expect(watchRow()).toEqual(before);
  });
});

describe("unlocking", () => {
  it("opens the form on the right code", async () => {
    const res = await post(`/edit/${token}`, { passcode: code });
    const html = await res.text();

    expect(res.status).toBe(200);
    expect(html).toContain("2027-03-01");
    expect(html).toContain("900");
  });

  it("accepts the code however it was typed", async () => {
    const html = await (await post(`/edit/${token}`, { passcode: ` ${code.toLowerCase()} ` })).text();
    expect(html).toContain("2027-03-01");
  });

  it("refuses a wrong code and still shows nothing", async () => {
    const res = await post(`/edit/${token}`, { passcode: "WRONG9" });
    const html = await res.text();

    expect(res.status).toBe(401);
    expect(html).not.toContain("2027-03-01");
  });

  // A six-character code is guessable at a few hundred million tries. The
  // point of the limit is that nobody gets a few hundred million tries.
  it("stops someone working through the codes", async () => {
    for (let i = 0; i < 10; i++) await post(`/edit/${token}`, { passcode: "WRONG9" });
    const blocked = await post(`/edit/${token}`, { passcode: "WRONG9" });

    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBeTruthy();
  });

  // Locking the TOKEN, not the address: otherwise one person guessing at one
  // search would lock every other subscriber out of theirs.
  it("locks only the search being guessed at", async () => {
    for (let i = 0; i < 11; i++) await post(`/edit/${token}`, { passcode: "WRONG9" });

    const other = await createRequest(env, {
      email: "sam@example.com", origin: "YVR", destinations: ["YYZ"],
      departStart: "2027-03-01", departEnd: "2027-05-29",
      returnStart: "2027-03-12", returnEnd: "2027-06-15",
      maxPriceCad: 900, tripLengthMin: 11, tripLengthMax: 17,
    });
    await approveRequest(env, other);
    const row = db.sqlite.prepare(
      "SELECT w.unsubscribe_token t, c.passcode p FROM watches w JOIN clients c ON c.id = w.client_id WHERE w.recipient_email = 'sam@example.com'"
    ).get() as { t: string; p: string };

    const res = await post(`/edit/${row.t}`, { passcode: row.p });
    expect(res.status).toBe(200);
  });
});

describe("saving", () => {
  const save = (over: Record<string, string> = {}) =>
    post(`/edit/${token}/save`, {
      passcode: code, departStart: "2027-04-01", departEnd: "2027-04-30",
      tripLengthMin: "6", tripLengthMax: "8", maxPriceCad: "750", ...over,
    });

  it("writes the change", async () => {
    const res = await save();
    expect(res.status).toBe(200);

    const row = watchRow();
    expect(row.depart_start).toBe("2027-04-01");
    expect(row.max_price_cad).toBe(750);
    expect(row.trip_length_min).toBe(6);
  });

  // The code is checked again on the write, not just at the gate. Without
  // that, the gate is decoration: anyone could post straight to /save.
  it("writes nothing without the code", async () => {
    const before = watchRow();
    const res = await save({ passcode: "WRONG9" });

    expect(res.status).toBe(401);
    expect(watchRow()).toEqual(before);
  });

  // The same ceiling the public form applies. An edit is a new ask about an
  // existing search, and it cannot buy more budget than a fresh ask could.
  it("refuses an edit that costs more than a new request may", async () => {
    const before = watchRow();
    const res = await save({
      departStart: "2027-04-01", departEnd: "2027-06-29",
      tripLengthMin: "1", tripLengthMax: "60",
    });

    expect(res.status).toBe(400);
    expect(await res.text()).toMatch(/shorter|tighter/i);
    expect(watchRow()).toEqual(before);
  });

  it("refuses a window wider than a visitor may ask for", async () => {
    const before = watchRow();
    const res = await save({ departStart: "2027-04-01", departEnd: "2027-12-31" });

    expect(res.status).toBe(400);
    expect(watchRow()).toEqual(before);
  });

  it("refuses dates in the wrong order", async () => {
    const before = watchRow();
    expect((await save({ departStart: "2027-05-01", departEnd: "2027-04-01" })).status).toBe(400);
    expect(watchRow()).toEqual(before);
  });

  it("says plainly that it saved", async () => {
    expect(await (await save()).text()).toMatch(/saved/i);
  });
});
