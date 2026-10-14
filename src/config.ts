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
  trackNextN: 3,
  dealThresholdPct: 0.3,
};

// `visited: false` is the new-city bonus from the Oct 2026 handoff -- these are the
// cities on the interest list, ranked above places already visited. YUL and LAS aren't
// mentioned either way in that list, so they're left as visited:true (neutral, no bonus)
// rather than guessing.
export const WEEKEND_TRIP_SCAN = {
  origin: "YVR",
  destinations: [
    // nearby (short-haul, no timezone gain -- a Friday-evening flight lands Friday
    // night, so only an early-Saturday departure avoids a Friday hotel):
    { code: "LAS", city: "Las Vegas", visited: true, nearby: true },
    { code: "LAX", city: "Los Angeles", visited: true, nearby: true },
    { code: "SFO", city: "San Francisco", visited: true, nearby: true },
    { code: "PHX", city: "Phoenix", visited: false, nearby: true },
    // far (east/central -- a Friday-evening/red-eye departure naturally lands Saturday):
    { code: "YYZ", city: "Toronto", visited: true, nearby: false },
    { code: "YUL", city: "Montreal", visited: true, nearby: false },
    { code: "YHZ", city: "Halifax", visited: true, nearby: false },
    { code: "BOS", city: "Boston", visited: false, nearby: false },
    { code: "ORD", city: "Chicago", visited: false, nearby: false },
    { code: "DCA", city: "Washington DC", visited: false, nearby: false },
    { code: "PHL", city: "Philadelphia", visited: false, nearby: false },
    { code: "IAH", city: "Houston", visited: false, nearby: false },
    { code: "MSY", city: "New Orleans", visited: false, nearby: false },
    { code: "ATL", city: "Atlanta", visited: false, nearby: false },
    { code: "DTW", city: "Detroit", visited: false, nearby: false },
  ],
  // How many upcoming plain (no-leave) Friday->Sunday weekends to scan each run. Kept
  // small on purpose: each weekend costs 1 search for "far" destinations and 2 (Friday-
  // departure + Saturday-departure) for "nearby" ones, times 2 providers. At the current
  // 11 far / 4 nearby split that's (11*1 + 4*2)*2 = 38 paid API calls per weekend scanned
  // -- raise this only with your SerpApi/Ignav plan's call budget in mind.
  weekendsAhead: 4,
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

export const ALERTS = {
  fromEmail: "onboarding@resend.dev",
  toEmail: "ryan.xu282@gmail.com",
};
