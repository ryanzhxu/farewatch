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

export const LONG_WEEKEND_SCAN = {
  origin: "YVR",
  destinations: ["YYZ", "YUL", "YHZ", "LAS", "LAX", "SFO", "PHX"],
  monthsAhead: 12,
  trackNextN: 1,
  dealThresholdPct: 0.3,
};

// Trimmed to the 9 "new city" (visited: false) destinations only -- part of the
// 2026-10 SerpApi-only, 7-calls/day budget rewrite. The previously-visited
// destinations (LAS, LAX, SFO, YYZ, YUL, YHZ) were dropped so the shared
// long-weekend + weekend-trip rotation pool stays small enough to cycle in a
// few days at 5 calls/day; see docs/superpowers/specs/2026-10-12-flight-alert-upgrades-design.md.
export const WEEKEND_TRIP_SCAN = {
  origin: "YVR",
  destinations: [
    // nearby (short-haul, no timezone gain -- a Friday-evening flight lands Friday
    // night, so only an early-Saturday departure avoids a Friday hotel):
    { code: "PHX", city: "Phoenix", visited: false, nearby: true },
    // far (east/central -- a Friday-evening/red-eye departure naturally lands Saturday):
    { code: "BOS", city: "Boston", visited: false, nearby: false },
    { code: "ORD", city: "Chicago", visited: false, nearby: false },
    { code: "DCA", city: "Washington DC", visited: false, nearby: false },
    { code: "PHL", city: "Philadelphia", visited: false, nearby: false },
    { code: "IAH", city: "Houston", visited: false, nearby: false },
    { code: "MSY", city: "New Orleans", visited: false, nearby: false },
    { code: "ATL", city: "Atlanta", visited: false, nearby: false },
    { code: "DTW", city: "Detroit", visited: false, nearby: false },
  ],
  // How many upcoming plain (no-leave) Friday->Sunday weekends to build into the
  // rotation pool. Kept at 1 (just the next weekend) now that the app runs on a
  // shared 7-calls/day budget rather than looping every destination every run.
  weekendsAhead: 1,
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

export const HKG_WATCH = {
  origin: "YVR",
  destination: "HKG",
  // Last valid outbound date so dateIn (dateOut + tripLengthDays) stays <= 2027-01-31.
  lastOutboundDate: "2027-01-17",
  tripLengthDays: 14,
};

export const ALERTS = {
  fromEmail: "onboarding@resend.dev",
  toEmail: "ryan.xu282@gmail.com",
  maxAlertPriceCad: 400,
};
