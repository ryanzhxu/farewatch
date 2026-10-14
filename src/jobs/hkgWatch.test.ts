import { describe, it, expect } from "vitest";
import { computeHkgCandidateDate, hkgWindowLengthDays } from "./hkgWatch";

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

describe("hkgWindowLengthDays", () => {
  it("counts inclusively when today equals lastOutboundDate", () => {
    expect(hkgWindowLengthDays("2027-01-17", "2027-01-17")).toBe(1);
  });
  it("counts the full span inclusively", () => {
    expect(hkgWindowLengthDays("2027-01-10", "2027-01-17")).toBe(8);
  });
  it("returns 0 the day after lastOutboundDate (window closed)", () => {
    expect(hkgWindowLengthDays("2027-01-18", "2027-01-17")).toBe(0);
  });
  it("returns a negative number well past lastOutboundDate (still closed)", () => {
    expect(hkgWindowLengthDays("2027-02-01", "2027-01-17")).toBeLessThan(0);
  });
});

describe("computeHkgCandidateDate + hkgWindowLengthDays composed as runHkgWatchTick calls them", () => {
  it("never produces a dateOut before 'today', across a full wrap, even simulated 60 days after the original anchor", () => {
    const lastOutboundDate = "2027-01-17";
    const today = "2026-12-12"; // ~60 days after the original anchor (2026-10-13)
    const windowLengthDays = hkgWindowLengthDays(today, lastOutboundDate);
    for (let position = 0; position < windowLengthDays * 2; position++) {
      const { dateOut } = computeHkgCandidateDate(today, position, windowLengthDays, 14);
      expect(dateOut >= today).toBe(true);
    }
  });
});
