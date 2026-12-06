import type { AlertEmailFields } from "./email";

/**
 * Every email shape the watch runner can actually send, with the same field
 * COMBINATIONS it builds -- not a hand-made sample.
 *
 * This exists because the preview endpoint used to send one fabricated deal
 * that always carried a "38% OFF USUAL" badge. Production only renders that
 * badge when a watch has a median threshold set and enough price history for
 * a rolling median, so the preview advertised a layout that many real emails
 * never use, while the three status shapes could not be previewed at all.
 *
 * Each entry maps to a real call site in watchRunner.ts. Keep them in step: if
 * a new shape is added there, add it here, or it ships unpreviewed.
 */
export interface PreviewEmail {
  label: string;
  fields: AlertEmailFields;
}

// Shared so every preview differs ONLY by the fields under test, which is what
// makes the five renders comparable side by side in an inbox.
const route = {
  jobLabel: "YVR to YYZ",
  origin: "YVR",
  destination: "YYZ",
  dateOut: "2026-12-21",
  dateIn: "2027-01-08",
};

// Real client emails carry both; the preview must show the footer a client
// sees, not a stripped-down owner variant. The token is deliberately not a
// 32-char hex string, so the link resolves to the dead-link page rather than
// unsubscribing anything: these land in the owner's inbox and get clicked.
const footer = {
  ref: "FW-PREV-IEW0",
  unsubscribeUrl: "https://farewatch.ryanxu.dev/u/preview",
  preview: true as const,
};

// One per L2 colour band, so the previews exercise all three states rather
// than only the one the first fixture happens to hit.
const NONSTOP = { outboundStops: 0, outboundLayovers: [], returnStops: 0, returnLayovers: [] };
const TIGHT = {
  outboundStops: 1, outboundLayovers: [{ code: "YYC", minutes: 40 }],
  returnStops: 0, returnLayovers: [],
};
const LONG = {
  outboundStops: 1, outboundLayovers: [{ code: "YXE", minutes: 415 }],
  returnStops: 2, returnLayovers: [{ code: "YWG", minutes: 95 }, { code: "YYC", minutes: 130 }],
};

const legTimes = {
  departureTime: "2026-12-21 06:05",
  arrivalTime: "2026-12-21 14:20",
  returnDepartureTime: "2027-01-08 18:10",
  returnArrivalTime: "2027-01-08 21:45",
};

export const PREVIEW_EMAILS: PreviewEmail[] = [
  {
    // watchRunner.ts deal alert, median !== null -- badge and CTA.
    label: "deal, median known",
    fields: { ...route, ...footer, ...legTimes, ...NONSTOP, price: 412, isDeal: true, dealPct: 40, medianPrice: 689 },
  },
  {
    // Same alert for a watch with no medianThresholdPct: capped on price
    // alone, so there is no percentage to show and no badge. A DIFFERENT
    // price from the shape above on purpose -- Gmail threads by subject, so
    // two previews sharing one would collapse into a single inbox entry and
    // the badge/no-badge comparison, the reason both are sent, would be
    // invisible.
    label: "deal, no median configured",
    fields: { ...route, ...footer, ...legTimes, ...TIGHT, price: 358, isDeal: true },
  },
  {
    // reportEverySearch, a price was found but it is not a deal.
    label: "status check, price found",
    fields: { ...route, ...footer, ...legTimes, ...LONG, price: 612, isDeal: false },
  },
  {
    // reportEverySearch, the search returned no offers at all.
    label: "status check, no flights",
    fields: { ...route, ...footer, isDeal: false, note: "No flights found for 2026-12-21 to 2027-01-08." },
  },
  {
    // Calendar screen found nothing near the cap: the dates are the WINDOW
    // searched, so this is the one shape with EARLIEST/LATEST headers.
    label: "screening report, nothing near the cap",
    fields: {
      ...route,
      ...footer,
      dateIn: "2027-06-24",
      price: 900,
      isDeal: false,
      screenedByCalendar: true,
      searchWindowTripDays: 14,
      note: "Screened 180 date pair(s) for a 14-day trip, 2026-12-21 to 2027-06-24. Nothing near the cap.",
    },
  },
];
