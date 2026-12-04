import { describe, it, expect } from "vitest";
import { allocateCallsPerTick } from "./watchBudget";

describe("allocateCallsPerTick", () => {
  it("returns {} for no active watches", () => {
    expect(allocateCallsPerTick([], 3)).toEqual({});
  });
  it("gives a single watch everything regardless of its weight", () => {
    expect(allocateCallsPerTick([{ id: "a", weight: 1 }], 3)).toEqual({ a: 3 });
  });
  it("splits evenly across equal weights", () => {
    expect(allocateCallsPerTick([{ id: "a", weight: 1 }, { id: "b", weight: 1 }, { id: "c", weight: 1 }], 3))
      .toEqual({ a: 1, b: 1, c: 1 });
  });
  it("gives the leftover call to the largest fractional remainder", () => {
    // weights 3,2,1 of 3 calls: exact shares 1.5, 1.0, 0.5 -> floors 1,1,0 (sum 2), 1 leftover
    // goes to the largest remainder (the weight-3 watch's 0.5 ties the weight-1 watch's 0.5;
    // first-in-array wins the tie)
    const result = allocateCallsPerTick([{ id: "a", weight: 3 }, { id: "b", weight: 2 }, { id: "c", weight: 1 }], 3);
    expect(Object.values(result).reduce((s, n) => s + n, 0)).toBe(3);
    expect(result.a).toBe(2);
    expect(result.b).toBe(1);
    expect(result.c).toBe(0);
  });
  it("returns {} rather than NaN when every watch has weight 0 (a malformed API call could bypass the form's min=1)", () => {
    expect(allocateCallsPerTick([{ id: "a", weight: 0 }, { id: "b", weight: 0 }], 3)).toEqual({});
  });
});
