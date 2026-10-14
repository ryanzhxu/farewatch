import { describe, it, expect } from "vitest";
import { computeHkgCandidateDate } from "./hkgWatch";

describe("computeHkgCandidateDate", () => {
  it("position 0 starts at the anchor date", () => {
    expect(computeHkgCandidateDate("2026-10-13", 0, 97, 14))
      .toEqual({ dateOut: "2026-10-13", dateIn: "2026-10-27" });
  });
  it("advances dateOut by `position` days", () => {
    expect(computeHkgCandidateDate("2026-10-13", 5, 97, 14))
      .toEqual({ dateOut: "2026-10-18", dateIn: "2026-11-01" });
  });
  it("wraps back to the anchor once position reaches windowLengthDays", () => {
    expect(computeHkgCandidateDate("2026-10-13", 97, 97, 14))
      .toEqual({ dateOut: "2026-10-13", dateIn: "2026-10-27" });
  });
});
