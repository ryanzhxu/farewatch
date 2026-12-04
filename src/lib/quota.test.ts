import { describe, it, expect } from "vitest";
import { accountsByLeastUsed } from "./quota";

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
