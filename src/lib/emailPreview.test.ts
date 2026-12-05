import { describe, it } from "vitest";
import { renderAlertEmail, sendAlert } from "./email";
import { ALERTS } from "../config";
import type { Env } from "../env";

declare const process: { env: Record<string, string | undefined> };

// Renders and sends the real template with no SerpApi call, so the footer
// treatment can be checked in an actual mail client for free. Values are from
// the live sweep on 2026-12-05; flight times are omitted rather than invented,
// and the template already handles their absence.
describe.skipIf(!process.env.LIVE_EMAIL)("email preview", () => {
  it("sends a calendar-screened deal alert to the owner", async () => {
    const env = { RESEND_API_KEY: process.env.RESEND_API_KEY } as Env;
    const { subject, html } = renderAlertEmail({
      jobLabel: "YVR to YYZ",
      origin: "YVR",
      destination: "YYZ",
      dateOut: "2026-12-26",
      dateIn: "2027-01-11",
      price: 495,
      isDeal: true,
      screenedByCalendar: true,
      unsubscribeUrl: `${ALERTS.publicBaseUrl}/u/${"0".repeat(32)}`,
    });
    await sendAlert(env, `[new look] ${subject}`, html);
    console.log(`SENT deal preview -> ${ALERTS.toEmail}`);
  }, 60_000);

  it("sends the non-deal search report too", async () => {
    const env = { RESEND_API_KEY: process.env.RESEND_API_KEY } as Env;
    const { subject, html } = renderAlertEmail({
      jobLabel: "YVR to YYZ",
      origin: "YVR",
      destination: "YYZ",
      dateOut: "2026-12-19",
      dateIn: "2027-01-12",
      price: 773,
      isDeal: false,
      screenedByCalendar: true,
      note: "Screened 1 date pair for a 24-day trip. Cheapest in-window was $773 CAD, above the $500 cap, so no second call was spent.",
    });
    await sendAlert(env, `[new look] ${subject}`, html);
    console.log(`SENT report preview -> ${ALERTS.toEmail}`);
  }, 60_000);
});
