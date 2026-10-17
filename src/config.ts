export const CX_WATCH = {
  origin: "YVR",
  destination: "CAN",
  // Outbound: CX865 YVR-HKG, connecting same-day to CX982 HKG-CAN.
  // Return: CX983 (noon) or CX953 (~5am) CAN-HKG, connecting to overnight CX888 HKG-YVR.
  outboundFlightNumbers: ["CX865", "CX982"],
  returnFlightNumbers: ["CX983", "CX953", "CX888"],
  windows: [
    { label: "fall", outboundStart: "09-20", outboundEnd: "10-05", tripLengthDays: 22 },
    { label: "winter", outboundStart: "02-01", outboundEnd: "02-15", tripLengthDays: 21 },
  ],
  candidatesPerWindow: 4,
};

// Shared end of the current search campaign -- both pools below only enumerate
// weekends/long-weekends up to this date. 2026-10-15 "now" through this date.
export const SEARCH_WINDOW_END = "2027-01-27";

export const LONG_WEEKEND_SCAN = {
  origin: "YVR",
  destinations: ["YYZ", "YUL", "YHZ", "LAS", "LAX", "SFO", "PHX", "ATL"],
  monthsAhead: 12,
  dealThresholdPct: 0.3,
  // Already booked independently (dec24-27) -- drop from the priority pool so no
  // further SerpApi calls are spent re-checking a trip that's no longer searchable.
  excludedDepartDates: ["2026-12-24"],
};

// Originally trimmed to the 9 "new city" (visited: false) destinations only, as part
// of the 2026-10 SerpApi-only, 7-calls/day budget rewrite -- see
// docs/superpowers/specs/2026-10-12-flight-alert-upgrades-design.md. The 6
// previously-visited destinations (LAS, LAX, SFO, YYZ, YUL, YHZ) were restored on
// 2026-10-17 once excluding the already-booked Christmas long weekend freed up
// priority-pool budget for the shared regular rotation.
export const WEEKEND_TRIP_SCAN = {
  origin: "YVR",
  destinations: [
    // nearby (short-haul, no timezone gain -- a Friday-evening flight lands Friday
    // night, so only an early-Saturday departure avoids a Friday hotel):
    { code: "PHX", city: "Phoenix", visited: false, nearby: true },
    { code: "LAS", city: "Las Vegas", visited: true, nearby: true },
    { code: "LAX", city: "Los Angeles", visited: true, nearby: true },
    { code: "SFO", city: "San Francisco", visited: true, nearby: true },
    // far (east/central -- a Friday-evening/red-eye departure naturally lands Saturday):
    { code: "BOS", city: "Boston", visited: false, nearby: false },
    { code: "ORD", city: "Chicago", visited: false, nearby: false },
    { code: "DCA", city: "Washington DC", visited: false, nearby: false },
    { code: "PHL", city: "Philadelphia", visited: false, nearby: false },
    { code: "IAH", city: "Houston", visited: false, nearby: false },
    { code: "MSY", city: "New Orleans", visited: false, nearby: false },
    { code: "ATL", city: "Atlanta", visited: false, nearby: false },
    { code: "DTW", city: "Detroit", visited: false, nearby: false },
    { code: "YYZ", city: "Toronto", visited: true, nearby: false },
    { code: "YUL", city: "Montreal", visited: true, nearby: false },
    { code: "YHZ", city: "Halifax", visited: true, nearby: false },
  ],
  budgetCapCad: 350,
  dealThresholdPct: 0.3,
  // Must land Saturday without needing a Friday hotel night: either the outbound departs
  // Friday and arrives Saturday (redeye / long-layover multi-stop, common on east/central
  // routes once time-zone gain is factored in), or it departs Saturday itself before this
  // hour (the west-coast fallback -- same-day short-haul flights land the same evening
  // regardless of departure time, so only an early-morning Saturday departure avoids a
  // Friday-night stay).
  saturdayDepartureCutoffHour: 8,
};

// Paused 2026-10-17 at user's request. Not currently cron-wired anyway (scheduled()
// in src/index.ts only calls runWeekendRotationTick), but these guard the manual
// /run/cx-watch and /run/hkg-watch endpoints too. Flip back to false to resume.
export const JOB_PAUSED = {
  cxWatch: true,
  hkgWatch: true,
};

export const HKG_WATCH = {
  origin: "YVR",
  destination: "HKG",
  // Last valid outbound date so dateIn (dateOut + tripLengthDays) stays <= 2027-01-31.
  lastOutboundDate: "2027-01-17",
  tripLengthDays: 14,
};

export const ALERTS = {
  fromEmail: "onboarding@resend.dev",
  toEmail: "owner-alt@example.com",
  maxAlertPriceCad: 400,
};

// 3 SerpApi free-tier accounts, 7/day each (250/month, with margin) = 21/day total.
export const CALLS_PER_ACCOUNT_PER_DAY = 7;
export const SERPAPI_ACCOUNT_COUNT = 3;
// 21 calls/day spread across the existing 7 cron fires/day.
export const CALLS_PER_TICK = (CALLS_PER_ACCOUNT_PER_DAY * SERPAPI_ACCOUNT_COUNT) / 7;
