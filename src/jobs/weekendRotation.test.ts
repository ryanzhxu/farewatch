import { describe, it, expect } from "vitest";
import { buildRotationPool } from "./weekendRotation";

describe("buildRotationPool", () => {
  const fromDate = new Date("2026-10-13T00:00:00Z");

  it("produces 17 combos total", () => {
    expect(buildRotationPool(fromDate)).toHaveLength(17);
  });

  it("includes exactly 7 long_weekend combos, one per destination", () => {
    const pool = buildRotationPool(fromDate);
    const lw = pool.filter(c => c.jobType === "long_weekend");
    expect(lw).toHaveLength(7);
    expect(new Set(lw.map(c => c.destination)).size).toBe(7);
  });

  it("includes PHX as two independent weekend_trip combos with distinct comboIds", () => {
    const pool = buildRotationPool(fromDate);
    const phx = pool.filter(c => c.jobType === "weekend_trip" && c.destination === "PHX");
    expect(phx).toHaveLength(2);
    expect(phx[0].comboId).not.toBe(phx[1].comboId);
    expect(phx.some(c => c.saturdayDepartureVariant === true)).toBe(true);
    expect(phx.some(c => c.saturdayDepartureVariant !== true)).toBe(true);
  });

  it("includes exactly 8 far weekend_trip destinations with one combo each", () => {
    const pool = buildRotationPool(fromDate);
    const farTrip = pool.filter(c => c.jobType === "weekend_trip" && c.destination !== "PHX");
    expect(farTrip).toHaveLength(8);
  });
});
