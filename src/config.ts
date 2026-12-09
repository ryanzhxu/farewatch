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

// Paused 2026-10-17 at user's request. Not currently cron-wired anyway (scheduled()
// in src/index.ts only calls runWatchesTick), but these guard the manual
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
  // send.ryanxu.dev verified in Resend 2026-11-20 (DNS records added via
  // Cloudflare) -- deliberately a subdomain, not the root, since ryanxu.dev's
  // root already has its own MX/SPF for real mail.
  fromEmail: "Farewatch <farewatch@send.ryanxu.dev>",
  maxAlertPriceCad: 400,
  // Base URL for links a recipient clicks (currently just /u/<token>).
  // Moves with the Worker/custom-domain rename -- see wrangler.jsonc.
  publicBaseUrl: "https://farewatch.ryanxu.dev",
};

// Opt-in calendar screening (src/jobs/calendarPlan.ts). OFF means every watch
// sweeps exactly as it does today -- the gate is sweepStrategy(), which returns
// "direct" unconditionally while this is false, so no watch can take the new
// path by accident. Flip to true to enable; only simple-pool watches whose plan
// costs strictly fewer calls than the direct sweep will actually use it.
export const CALENDAR_SCREENING_ENABLED = true;

// 6 SerpApi free-tier accounts, 7/day each (250/month, with margin) = 42/day.
//
// 7 rather than 250/30 = 8.3 on purpose: a month's allowance spent evenly
// still leaves room for the retries and the odd manual run. Observed
// 2026-12-07, before the three new accounts went in: one account had reached
// 250/250 and was dead for the month while the other two sat at 157 and 173,
// so the margin is doing real work.
export const CALLS_PER_ACCOUNT_PER_DAY = 7;
export const SERPAPI_ACCOUNT_COUNT = 6;
/**
 * The hours the cron fires, UTC. MUST match triggers.crons in wrangler.jsonc.
 *
 * Listed rather than counted because the allocator needs to know WHICH tick of
 * the day this is, not just how many there are: it carries each watch's
 * fractional share forward, and that only works against a consecutive ordinal.
 * Handing it the clock hour instead made the carry jump by three or four and
 * quietly starved the smallest watch.
 */
export const CRON_HOURS = [0, 3, 7, 10, 14, 17, 21];

/** Scheduled cron fires per day -- see triggers.crons in wrangler.jsonc. */
export const TICKS_PER_DAY = CRON_HOURS.length;

/**
 * Which tick of the day an hour belongs to, 0-based.
 *
 * A manual run at an off-schedule hour counts as the most recent tick rather
 * than no tick at all, so /run endpoints never get an out-of-range index.
 */
export function tickIndexForHour(hour: number): number {
  let index = 0;
  for (let i = 0; i < CRON_HOURS.length; i++) if (hour >= CRON_HOURS[i]) index = i;
  return index;
}
// 42 calls/day spread across the existing 7 cron fires/day, split across
// active `watches` rows by weight -- see src/jobs/watchRunner.ts.
export const CALLS_PER_TICK = (CALLS_PER_ACCOUNT_PER_DAY * SERPAPI_ACCOUNT_COUNT) / TICKS_PER_DAY;

/**
 * The owner's own address.
 *
 * Read from a secret, not written in source. It used to live in ALERTS as a
 * literal, which put it in every clone of this repository's history -- the one
 * place a personal address cannot be deleted from afterwards.
 */
export function ownerEmail(env: { OWNER_EMAIL?: string }): string {
  const value = env.OWNER_EMAIL?.trim();
  if (!value) throw new Error("OWNER_EMAIL is not set; owner-facing mail cannot be addressed");
  return value;
}
