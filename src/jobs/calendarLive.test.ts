import { describe, it, expect } from "vitest";
import { planCalendarSweep, screenCalendarPoints, pickCalendarCandidate } from "./calendarPlan";
import { searchSerpApiCalendar } from "../providers/serpapiCalendar";
import type { NormalizedWatch } from "./watchPool";

// This project's tsconfig targets Workers and has no Node types, so the key
// arrives through the environment rather than by reading .dev.vars from disk.
declare const process: { env: Record<string, string | undefined> };

// EXACT production row for "Friend watch: ruther_yyz", read from D1 2026-12-04.
const ruther: NormalizedWatch = {
  id: "ruther-live",
  origin: "YVR",
  cities: [{ code: "YYZ", nearby: false }],
  departStart: "2026-12-19",
  departEnd: "2026-12-26",
  returnStart: "2027-01-04",
  returnEnd: "2027-01-12",
  maxPriceCad: 500,
  currency: "CAD",
  requireSaturdayArrival: false,
  medianThresholdPct: null,
  poolType: null,
  reportEverySearch: false, tripLengthMin: null, tripLengthMax: null, tripType: "return" as const,
};

// Spends real SerpApi searches, so `npm test` skips it. Run it deliberately
// before flipping CALENDAR_SCREENING_ENABLED on, to confirm the live engine
// still behaves as measured:
//
//   SERPAPI_KEY=$(grep '^SERPAPI_KEY=' .dev.vars | cut -d= -f2) LIVE_SERPAPI=1 \
//     npx vitest run src/jobs/calendarLive.test.ts --reporter=verbose --disable-console-intercept
describe.skipIf(!process.env.LIVE_SERPAPI)("LIVE end-to-end against the real calendar engine", () => {
  it("plans, calls, screens and picks on the real production watch", async () => {
    const apiKey = process.env.SERPAPI_KEY!;
    const plan = planCalendarSweep(ruther)!;
    console.log(`\nPLAN: ${plan.queries.length} calendar calls vs ${1 * 8 * 9} direct calls for a full sweep`);

    // 16 days puts every departure's return inside Jan 4-12; 24 days puts all
    // but one outside it, so the pair exercises both the happy path and the
    // return-window filter against live data.
    for (const length of [16, 24]) {
      const query = plan.queries.find((q) => q.tripLengthDays === length)!;
      const points = await searchSerpApiCalendar(query, apiKey);
      const screened = screenCalendarPoints(ruther, query.destination, points);
      const candidate = pickCalendarCandidate(ruther, screened);

      console.log(`\n--- ${query.origin}->${query.destination}, ${length}-day trip, ${query.rangeStart}..${query.rangeEnd}`);
      console.log(`    engine returned ${points.length} points; ${screened.length} inside the watch's return window`);
      for (const p of points) {
        const kept = screened.some((s) => s.combo.dateOut === p.outboundDate);
        console.log(
          `      ${p.outboundDate} -> ${p.returnDate}  $${p.price}${p.lowPrice ? " LOW" : ""}  ${kept ? "KEPT" : "dropped (return outside Jan 4-12)"}`
        );
      }
      console.log(
        `    candidate (cap $500): ${candidate ? `$${candidate.price} on ${candidate.combo.dateOut}->${candidate.combo.dateIn}` : "none -- no stage-two call spent"}`
      );

      expect(points.length).toBeGreaterThan(0);
      // This fixture is a RETURN watch, so every screened combo must have one.
      expect(screened.every((s) => !!s.combo.dateIn && s.combo.dateIn >= ruther.returnStart && s.combo.dateIn <= ruther.returnEnd)).toBe(true);
      expect(screened.every((s) => s.combo.dateOut >= ruther.departStart && s.combo.dateOut <= ruther.departEnd)).toBe(true);
      if (candidate) expect(candidate.price).toBeLessThanOrEqual(ruther.maxPriceCad);
    }
  }, 120_000);
});
