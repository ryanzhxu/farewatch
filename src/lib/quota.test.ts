import { describe, it, expect } from "vitest";
import { accountsByLeastUsed, serpApiAccounts } from "./quota";
import { SERPAPI_ACCOUNT_COUNT, CALLS_PER_TICK, CALLS_PER_ACCOUNT_PER_DAY, TICKS_PER_DAY } from "../config";

const abc = [{ name: "a" }, { name: "b" }, { name: "c" }];

describe("accountsByLeastUsed", () => {
  it("tries the least-used account first so one account can't absorb the whole day", () => {
    const order = accountsByLeastUsed(abc, { a: 7, b: 2, c: 0 });
    expect(order.map((x) => x.name)).toEqual(["c", "b", "a"]);
  });

  it("keeps declaration order among accounts used equally", () => {
    const order = accountsByLeastUsed(abc, { a: 3, b: 3, c: 3 });
    expect(order.map((x) => x.name)).toEqual(["a", "b", "c"]);
  });

  it("treats an account with no row yet as unused", () => {
    const order = accountsByLeastUsed(abc, { a: 4, b: 1 });
    expect(order.map((x) => x.name)).toEqual(["c", "b", "a"]);
  });
});

// Six free accounts as of 2026-12-07. The count and the key list are two
// places that have to agree: a key declared but not counted is quota we pay
// nothing for and never spend, and a count without a key would reserve calls
// against an account that does not exist.
describe("the account pool", () => {
  it("counts exactly as many accounts as it has keys", () => {
    const env = {
      SERPAPI_KEY: "k1", SERPAPI_KEY_2: "k2", SERPAPI_KEY_3: "k3",
      SERPAPI_KEY_4: "k4", SERPAPI_KEY_5: "k5", SERPAPI_KEY_6: "k6",
    } as never;

    expect(serpApiAccounts(env)).toHaveLength(SERPAPI_ACCOUNT_COUNT);
  });

  it("gives every account its own name, or the budget table collides", () => {
    const env = {
      SERPAPI_KEY: "k1", SERPAPI_KEY_2: "k2", SERPAPI_KEY_3: "k3",
      SERPAPI_KEY_4: "k4", SERPAPI_KEY_5: "k5", SERPAPI_KEY_6: "k6",
    } as never;
    const names = serpApiAccounts(env).map((a) => a.name);

    expect(new Set(names).size).toBe(names.length);
  });

  // The daily budget is derived, not typed in twice.
  it("spreads the whole day's allowance across the ticks", () => {
    expect(CALLS_PER_TICK).toBe((CALLS_PER_ACCOUNT_PER_DAY * SERPAPI_ACCOUNT_COUNT) / TICKS_PER_DAY);
    expect(CALLS_PER_TICK).toBe(6);
  });
});
