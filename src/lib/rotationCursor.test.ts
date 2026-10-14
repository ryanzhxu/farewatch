import { describe, it, expect } from "vitest";
import { indexForPosition } from "./rotationCursor";

describe("indexForPosition", () => {
  it("returns position unchanged when under poolSize", () => {
    expect(indexForPosition(3, 17)).toBe(3);
  });
  it("wraps when position reaches poolSize", () => {
    expect(indexForPosition(17, 17)).toBe(0);
  });
  it("wraps correctly for positions multiple pool-sizes past the end", () => {
    expect(indexForPosition(97, 97)).toBe(0);
    expect(indexForPosition(100, 97)).toBe(3);
  });
  it("throws rather than returning NaN when poolSize is 0", () => {
    expect(() => indexForPosition(0, 0)).toThrow();
  });
});
