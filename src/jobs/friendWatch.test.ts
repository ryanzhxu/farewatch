import { describe, it, expect } from "vitest";
import { datesInRange, buildFriendPool } from "./friendWatch";
import type { FriendWatch } from "../config";

describe("datesInRange", () => {
  it("is inclusive of both endpoints", () => {
    expect(datesInRange("2026-12-19", "2026-12-21")).toEqual(["2026-12-19", "2026-12-20", "2026-12-21"]);
  });
  it("returns a single date when start equals end", () => {
    expect(datesInRange("2026-12-19", "2026-12-19")).toEqual(["2026-12-19"]);
  });
});

describe("buildFriendPool", () => {
  const watch: FriendWatch = {
    id: "test_watch",
    email: "friend@example.com",
    origin: "YVR",
    destination: "YYZ",
    departRange: { start: "2026-12-19", end: "2026-12-26" },
    returnRange: { start: "2027-01-04", end: "2027-01-12" },
    maxPriceCad: 350,
  };

  it("produces the full depart x return cross-product", () => {
    const pool = buildFriendPool([watch]);
    expect(pool).toHaveLength(8 * 9);
    expect(pool.every((c) => c.watch === watch)).toBe(true);
    expect(pool[0]).toEqual({ watch, dateOut: "2026-12-19", dateIn: "2027-01-04" });
    expect(pool[pool.length - 1]).toEqual({ watch, dateOut: "2026-12-26", dateIn: "2027-01-12" });
  });

  it("is empty for an empty watch list", () => {
    expect(buildFriendPool([])).toEqual([]);
  });
});
