import { describe, it, expect } from "vitest";
import { planCalendarSweep, screenCalendarPoints, pickCalendarCandidate } from "./calendarPlan";
import { searchSerpApiCalendar } from "../providers/serpapiCalendar";
import { searchSerpApi, searchSerpApiReturnLeg } from "../providers/serpapi";
import { renderAlertEmail, sendAlert } from "../lib/email";
import { ALERTS, ownerEmail } from "../config";
import type { NormalizedWatch } from "./watchPool";
import type { Env } from "../env";

declare const process: { env: Record<string, string | undefined> };

// "Friend watch: ruther_yyz" exactly as it sits in production D1, EXCEPT that
// recipientEmail is deliberately absent here. The real row mails the friend;
// a rehearsal must not. sendAlert with no `to` falls back to ownerEmail(env as never),
// which is the owner's own inbox.
const watch: NormalizedWatch = {
  id: "ruther-live-email",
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
  reportEverySearch: true, tripLengthMin: null, tripLengthMax: null, tripType: "return" as const,
};

// Renders in the footer so the real link treatment is visible, but points at a
// token no watch owns -- clicking it 404s rather than unsubscribing anyone.
const DEMO_UNSUBSCRIBE = `${ALERTS.publicBaseUrl}/u/${"0".repeat(32)}`;

describe.skipIf(!process.env.LIVE_SERPAPI)("LIVE calendar sweep that actually emails", () => {
  it("screens a window, prices the winner, and sends the deal alert", async () => {
    const apiKey = process.env.SERPAPI_KEY!;
    const env = { RESEND_API_KEY: process.env.RESEND_API_KEY } as Env;
    const plan = planCalendarSweep(watch)!;

    // 16-day trip: every departure Dec 19-26 lands a return inside Jan 4-12.
    const q = plan.queries.find((x) => x.tripLengthDays === 16)!;
    const points = await searchSerpApiCalendar(q, apiKey);
    const screened = screenCalendarPoints(watch, q.destination, points);

    console.log(`\nSTAGE 1  calendar  ${q.origin}->${q.destination} ${q.tripLengthDays}d  ${q.rangeStart}..${q.rangeEnd}`);
    console.log(`STAGE 1  ${points.length} points, ${screened.length} in window`);
    for (const s of screened) console.log(`STAGE 1    ${s.combo.dateOut} -> ${s.combo.dateIn}  $${s.price}${s.lowPrice ? "  LOW" : ""}`);

    const cheapestInWindow = Math.min(...screened.map((s) => s.price));
    const realCandidate = pickCalendarCandidate(watch, screened);
    console.log(`STAGE 1  cheapest in-window $${cheapestInWindow}; under real $${watch.maxPriceCad} cap: ${realCandidate ? "yes" : "NO"}`);

    // Rehearsal only: if nothing clears the real cap today, lift it just past
    // the cheapest live fare so the deal path still runs end to end. Every
    // value in the resulting email -- price, dates, flight times -- is live.
    // Only the threshold that classifies it as a deal is artificial.
    const rehearsal = realCandidate ? watch : { ...watch, maxPriceCad: cheapestInWindow };
    if (!realCandidate) console.log(`STAGE 1  REHEARSAL CAP raised to $${cheapestInWindow} so the deal path exercises`);
    const candidate = pickCalendarCandidate(rehearsal, screened);
    expect(candidate).not.toBeNull();

    // STAGE 2 -- the real google_flights call the runner would spend on a hit.
    const { offers, priceInsights } = await searchSerpApi(
      { origin: candidate!.combo.origin, destination: candidate!.combo.destination, dateOut: candidate!.combo.dateOut, dateIn: candidate!.combo.dateIn },
      apiKey
    );
    expect(offers.length).toBeGreaterThan(0);
    let best = offers.reduce((a, b) => (a.price < b.price ? a : b));
    console.log(`STAGE 2  google_flights  ${offers.length} offers, cheapest $${best.price}, priceLevel=${priceInsights?.priceLevel}`);

    let hasReturn = false;
    if (best.departureToken) {
      const back = await searchSerpApiReturnLeg(
        { origin: candidate!.combo.origin, destination: candidate!.combo.destination, dateOut: candidate!.combo.dateOut, dateIn: candidate!.combo.dateIn },
        best.departureToken,
        apiKey
      );
      if (back.offers.length) {
        const chosen = back.offers.reduce((a, b) => (a.price < b.price ? a : b));
        console.log(`STAGE 2b return leg  ${back.offers.length} offers, chosen $${chosen.price}`);
        hasReturn = true;
        var returnLeg = chosen;
      }
    }

    const { subject, html } = renderAlertEmail({
      jobLabel: `${candidate!.combo.origin} to ${candidate!.combo.destination}`,
      origin: candidate!.combo.origin,
      destination: candidate!.combo.destination,
      dateOut: candidate!.combo.dateOut,
      dateIn: candidate!.combo.dateIn!,
      price: Math.round(hasReturn ? returnLeg!.price : best.price),
      isDeal: true,
      departureTime: best.departureTime,
      arrivalTime: best.arrivalTime,
      returnDepartureTime: hasReturn ? returnLeg!.departureTime : undefined,
      returnArrivalTime: hasReturn ? returnLeg!.arrivalTime : undefined,
      unsubscribeUrl: DEMO_UNSUBSCRIBE,
      screenedByCalendar: true,
    });

    await sendAlert(env, subject, html);
    console.log(`SENT  "${subject}"  ->  ${ownerEmail(env as never)}\n`);
  }, 180_000);

  it("sends the screened-nothing report for a window with no candidate", async () => {
    const apiKey = process.env.SERPAPI_KEY!;
    const env = { RESEND_API_KEY: process.env.RESEND_API_KEY } as Env;
    const plan = planCalendarSweep(watch)!;

    // 24-day trip: only Dec 19 -> Jan 12 lands in the return window, and it is
    // over the cap, so the sweep stops after one call.
    const q = plan.queries.find((x) => x.tripLengthDays === 24)!;
    const points = await searchSerpApiCalendar(q, apiKey);
    const screened = screenCalendarPoints(watch, q.destination, points);
    const candidate = pickCalendarCandidate(watch, screened);

    console.log(`\nSTAGE 1  calendar  ${q.tripLengthDays}d  ${points.length} points, ${screened.length} in window`);
    console.log(`         candidate: ${candidate ? "yes" : "none -- no stage-two call spent"}`);
    expect(candidate).toBeNull();

    const cheapest = screened.length ? Math.min(...screened.map((s) => s.price)) : undefined;
    const { subject, html } = renderAlertEmail({
      jobLabel: `${q.origin} to ${q.destination}`,
      origin: q.origin,
      destination: q.destination,
      dateOut: q.rangeStart,
      dateIn: q.rangeEnd,
      isDeal: false,
      price: cheapest,
      screenedByCalendar: true,
      note: `Screened ${screened.length} date pair(s) for a ${q.tripLengthDays}-day trip between ${q.rangeStart} and ${q.rangeEnd}. Cheapest in-window was $${cheapest} CAD — above the $${watch.maxPriceCad} cap, so no deal and no second call.`,
    });

    await sendAlert(env, subject, html);
    console.log(`SENT  "${subject}"  ->  ${ownerEmail(env as never)}\n`);
  }, 180_000);
});
