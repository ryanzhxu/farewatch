import { describe, it, expect } from "vitest";
import { hourToSlot } from "./index";

describe("hourToSlot", () => {
  it("maps 17 and 21 to hkg", () => {
    expect(hourToSlot(17)).toBe("hkg");
    expect(hourToSlot(21)).toBe("hkg");
  });
  it("maps 0, 3, 7, 10, 14 to weekend", () => {
    for (const h of [0, 3, 7, 10, 14]) expect(hourToSlot(h)).toBe("weekend");
  });
  it("throws for any hour outside the configured cron set", () => {
    expect(() => hourToSlot(12)).toThrow();
  });
});
