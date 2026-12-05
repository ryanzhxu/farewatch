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
    await sendAlert(env, `[footer option C] ${subject}`, html);
    console.log(`SENT preview -> ${ALERTS.toEmail}`);
  }, 60_000);
});
