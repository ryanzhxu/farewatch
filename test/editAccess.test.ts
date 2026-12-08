import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createTestEnv, stubNetwork, type TestDb } from "./fakeD1";
import { generatePasscode, PASSCODE_ALPHABET, findEditTarget } from "../src/lib/editAccess";
import { createRequest, approveRequest } from "../src/lib/requests";

let env: never;
let db: TestDb;

beforeEach(() => {
  const made = createTestEnv();
  env = made.env as never;
  db = made.db;
  vi.stubGlobal("fetch", vi.fn(stubNetwork({}).fetchImpl));
});
afterEach(() => vi.unstubAllGlobals());

describe("generatePasscode", () => {
  it("is short enough to retype off a screen", () => {
    expect(generatePasscode()).toHaveLength(6);
  });

  // Read aloud, typed on a phone, sometimes copied by hand. A code containing
  // both O and 0 is a support request waiting to happen.
  it("contains no character that can be mistaken for another", () => {
    for (const forbidden of ["O", "0", "I", "1", "L"]) {
      expect(PASSCODE_ALPHABET).not.toContain(forbidden);
    }
    for (let i = 0; i < 200; i++) {
      for (const ch of generatePasscode()) expect(PASSCODE_ALPHABET).toContain(ch);
    }
  });

  it("is not the same code twice", () => {
    const seen = new Set(Array.from({ length: 50 }, generatePasscode));
    expect(seen.size).toBeGreaterThan(45);
  });
});

describe("the edit target", () => {
  const approve = async () => {
    const id = await createRequest(env, {
      email: "priya@example.com", origin: "YVR", destinations: ["YYZ"],
      departStart: "2027-03-01", departEnd: "2027-05-29",
      returnStart: "2027-03-12", returnEnd: "2027-06-15",
      maxPriceCad: 900, tripLengthMin: 11, tripLengthMax: 17,
    });
    return approveRequest(env, id);
  };

  it("gets a passcode the moment the watch goes live", async () => {
    await approve();
    const row = db.sqlite.prepare("SELECT passcode FROM clients").get() as { passcode: string };
    expect(row.passcode).toHaveLength(6);
  });

  it("is found by the token in the email", async () => {
    await approve();
    const token = (db.sqlite.prepare("SELECT unsubscribe_token t FROM watches").get() as { t: string }).t;

    const target = await findEditTarget(env, token);
    expect(target?.watch.origin).toBe("YVR");
    expect(target?.passcode).toHaveLength(6);
  });

  it("is nothing at all for a token we never issued", async () => {
    expect(await findEditTarget(env, "0".repeat(32))).toBeNull();
  });

  // Everyone approved before this existed has no code. Looking them up has to
  // mint one rather than leave them unable to edit forever.
  it("mints a code for a subscriber who predates them", async () => {
    await approve();
    db.sqlite.prepare("UPDATE clients SET passcode = NULL").run();
    const token = (db.sqlite.prepare("SELECT unsubscribe_token t FROM watches").get() as { t: string }).t;

    const target = await findEditTarget(env, token);
    expect(target?.passcode).toHaveLength(6);
    const stored = db.sqlite.prepare("SELECT passcode FROM clients").get() as { passcode: string };
    expect(stored.passcode).toBe(target?.passcode);
  });
});
