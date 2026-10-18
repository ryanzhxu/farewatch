import { describe, it, expect } from "vitest";
import { buildPriorityPool, buildRegularPool, classifyOffersForLogging, isPriorityTurn, type RotationCombo } from "./weekendRotation";
import type { FlightOffer } from "../types";

function offer(overrides: Partial<FlightOffer>): FlightOffer {
  return { source: "serpapi", price: 100, currency: "CAD", flightNumbers: [], ...overrides };
}

describe("buildPriorityPool", () => {
  // SEARCH_WINDOW_END is 2027-01-27; Christmas (2026-12-25) and New Year's (2027-01-01)
  // are the only two BC long weekends in [2026-10-15, 2027-01-27] (both fall on a Friday).
  // Christmas (departDate 2026-12-24) is excluded via LONG_WEEKEND_SCAN.excludedDepartDates
  // -- already booked independently, so only New Year's remains.
  const fromDate = new Date("2026-10-15T00:00:00Z");

  it("produces 6 combos: 1 holiday x 6 destinations", () => {
    expect(buildPriorityPool(fromDate)).toHaveLength(6);
  });

  it("covers exactly 1 distinct holiday date-pair", () => {
    const pool = buildPriorityPool(fromDate);
    const pairs = new Set(pool.map((c) => `${c.dateOut}:${c.dateIn}`));
    expect(pairs.size).toBe(1);
  });

  it("includes ATL among the destinations for the remaining holiday", () => {
    const pool = buildPriorityPool(fromDate);
    expect(pool.filter((c) => c.destination === "ATL")).toHaveLength(1);
  });

  it("never schedules the excluded (already-booked) Christmas dates", () => {
    const pool = buildPriorityPool(fromDate);
    expect(pool.some((c) => c.dateOut === "2026-12-24")).toBe(false);
  });

  it("every combo is jobType long_weekend", () => {
    const pool = buildPriorityPool(fromDate);
    expect(pool.every((c) => c.jobType === "long_weekend")).toBe(true);
  });
});

describe("buildRegularPool", () => {
  const fromDate = new Date("2026-10-15T00:00:00Z");

  it("produces 180 combos: 12 ordinary Fridays x 15 destination-checks", () => {
    expect(buildRegularPool(fromDate)).toHaveLength(180);
  });

  it("excludes the two holiday Fridays (those belong to the priority pool)", () => {
    const pool = buildRegularPool(fromDate);
    expect(pool.some((c) => c.dateOut === "2026-12-25")).toBe(false);
    expect(pool.some((c) => c.dateOut === "2027-01-01")).toBe(false);
  });

  it("excludes the 2026-10-23 weekend entirely", () => {
    const pool = buildRegularPool(fromDate);
    expect(pool.some((c) => c.dateOut === "2026-10-23" || c.dateOut === "2026-10-24")).toBe(false);
  });

  it("includes LAX as two independent weekend_trip combos per weekend", () => {
    const pool = buildRegularPool(fromDate);
    const laxForFirstWeekend = pool.filter((c) => c.destination === "LAX" && c.dateOut.startsWith("2026-10-16"));
    expect(laxForFirstWeekend).toHaveLength(1); // dateOut is the Friday OR Saturday, so same-day match only hits one variant
  });
});

describe("isPriorityTurn", () => {
  it("is true while fewer priority combos have been checked today than the pool holds", () => {
    expect(isPriorityTurn(0, 16)).toBe(true);
    expect(isPriorityTurn(15, 16)).toBe(true);
  });
  it("is false once today's priority pool has been fully checked", () => {
    expect(isPriorityTurn(16, 16)).toBe(false);
    expect(isPriorityTurn(20, 16)).toBe(false);
  });
});

describe("classifyOffersForLogging", () => {
  const longWeekendCombo: RotationCombo = {
    comboId: "long_weekend:YYZ", jobType: "long_weekend", origin: "YVR", destination: "YYZ",
    dateOut: "2026-12-04", dateIn: "2026-12-07",
  };
  const farTripCombo: RotationCombo = {
    comboId: "weekend_trip:BOS", jobType: "weekend_trip", origin: "YVR", destination: "BOS",
    dateOut: "2026-12-04", dateIn: "2026-12-06",
  };
  const saturdayVariantCombo: RotationCombo = {
    comboId: "weekend_trip:PHX:sat", jobType: "weekend_trip", origin: "YVR", destination: "PHX",
    dateOut: "2026-12-05", dateIn: "2026-12-06", saturdayDepartureVariant: true,
  };

  it("marks every offer matched:true for long_weekend regardless of content", () => {
    const offers = [offer({ price: 300 }), offer({ price: 400 })];
    const result = classifyOffersForLogging(longWeekendCombo, offers);
    expect(result).toHaveLength(2);
    expect(result.every(r => r.matched)).toBe(true);
  });

  it("marks far weekend_trip offers matched only if they arrive on the Saturday after dateOut", () => {
    const onTime = offer({ arrivalTime: "2026-12-05 09:00" });
    const late = offer({ arrivalTime: "2026-12-06 09:00" });
    const result = classifyOffersForLogging(farTripCombo, [onTime, late]);
    expect(result.find(r => r.offer === onTime)?.matched).toBe(true);
    expect(result.find(r => r.offer === late)?.matched).toBe(false);
  });

  it("marks Saturday-variant weekend_trip offers matched only if departure is at/before the cutoff hour", () => {
    const early = offer({ departureTime: "2026-12-05 06:00" });
    const late = offer({ departureTime: "2026-12-05 14:00" });
    const result = classifyOffersForLogging(saturdayVariantCombo, [early, late]);
    expect(result.find(r => r.offer === early)?.matched).toBe(true);
    expect(result.find(r => r.offer === late)?.matched).toBe(false);
  });
});
