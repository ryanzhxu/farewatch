import { describe, it, expect } from "vitest";
import { buildRotationPool, classifyOffersForLogging, type RotationCombo } from "./weekendRotation";
import type { FlightOffer } from "../types";

function offer(overrides: Partial<FlightOffer>): FlightOffer {
  return { source: "serpapi", price: 100, currency: "CAD", flightNumbers: [], ...overrides };
}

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
