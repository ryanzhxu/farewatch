import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createTestEnv, stubNetwork, type TestDb } from "./fakeD1";
import { createWatch, listAllWatches } from "../src/lib/watches";

// Captured before anything is spied on; binding inside the helper captured
// the spy itself and recursed.
const REAL_RANDOM = crypto.getRandomValues.bind(crypto);
const REAL_UUID = crypto.randomUUID.bind(crypto);

let env: never;
let db: TestDb;

beforeEach(() => {
  const made = createTestEnv();
  env = made.env as never;
  db = made.db;
  vi.stubGlobal("fetch", vi.fn(stubNetwork({}).fetchImpl));
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const watch = (name: string) => ({
  name, origin: "YVR", destinationType: "cities" as const, destinations: ["YYZ"],
  departStart: "2027-05-01", departEnd: "2027-05-10",
  returnStart: "2027-05-08", returnEnd: "2027-05-20",
  maxPriceCad: 900, priorityWeight: 1,
});

/**
 * public_ref is four hex characters and the column is UNIQUE on both watches
 * and clients. Two draws from 65,536 collide more often than "never": the
 * chance is the number of existing rows over 65,536 on every insert, and it
 * grows as the table does.
 *
 * Found through a test that failed on CI roughly once in a thousand runs and
 * never locally. Without a retry, the collision is not a cosmetic clash -- it
 * is an exception out of createWatch, which means an approval that fails with
 * a database error for no reason the operator can see.
 */
describe("a reference that is already taken", () => {
  /**
   * Forces the NEXT two-byte draw -- the one randomRef makes -- to a given
   * reference, then lets everything else be random.
   *
   * An earlier version forced the first two draws to a fixed value and
   * claimed to test a collision. It did not: creating the first watch also
   * creates a client, which consumes a draw of its own, so the forced values
   * never reached the watch references and the test passed against unfixed
   * code. Both watches here belong to the same owner, so the second creates
   * no client and the only draw left is the one under test.
   */
  const forceNextRef = (hex: string) => {
    let used = false;
    vi.stubGlobal("crypto", {
      ...globalThis.crypto,
      randomUUID: () => REAL_UUID(),
      getRandomValues: (arr: Uint8Array) => {
        if (arr.length === 2 && !used) {
          used = true;
          arr[0] = parseInt(hex.slice(0, 2), 16);
          arr[1] = parseInt(hex.slice(2, 4), 16);
          return arr;
        }
        return REAL_RANDOM(arr as never);
      },
    });
  };

  it("does not fail the watch that drew it", async () => {
    await createWatch(env, watch("first"));
    const taken = (await listAllWatches(env))[0].searchRef!;

    forceNextRef(taken);
    await expect(createWatch(env, watch("second"))).resolves.toBeTruthy();
  });

  it("gives that watch a reference of its own", async () => {
    await createWatch(env, watch("first"));
    const taken = (await listAllWatches(env))[0].searchRef!;

    forceNextRef(taken);
    await createWatch(env, watch("second"));

    const refs = (await listAllWatches(env)).map((w) => w.searchRef);
    expect(new Set(refs).size).toBe(2);
    expect(refs.every((r) => /^[0-9A-F]{4}$/.test(r ?? ""))).toBe(true);
  });
});
