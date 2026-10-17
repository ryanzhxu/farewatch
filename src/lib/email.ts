import type { Env } from "../env";
import { ALERTS } from "../config";

export interface AlertEmailFields {
  jobLabel: string;
  origin: string;
  destination: string;
  dateOut: string;
  dateIn: string;
  price?: number;
  source: string;
  isDeal: boolean;
  dealPct?: number;
  medianPrice?: number;
  note?: string;
  rawOffer?: unknown;
}

export function escapeHtml(str: string): string {
  return str.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c] as string);
}

export function renderAlertEmail(fields: AlertEmailFields): { subject: string; html: string } {
  const { jobLabel, origin, destination, dateOut, dateIn, price, source, isDeal, dealPct, medianPrice, note, rawOffer } = fields;

  const subject = note
    ? `Checked: ${jobLabel} — ${note}`
    : isDeal
      ? `${jobLabel}: $${price} CAD`
      : `Checked: ${jobLabel} ($${price} CAD)`;

  const badge =
    isDeal && dealPct !== undefined
      ? `<span style="display:inline-block; border:1px solid #1c1a17; color:#1c1a17; font-size:12px; font-weight:bold; letter-spacing:0.5px; padding:5px 10px; border-radius:3px;">${dealPct}% OFF USUAL</span>`
      : "";

  const prose = note
    ? note
    : isDeal
      ? `That's $${price} CAD &mdash; well below ${medianPrice !== undefined ? `the usual ~$${Math.round(medianPrice)} this route runs` : "anything this route normally runs"}. Found via ${source}.`
      : `Checked ${jobLabel} for ${dateOut}&ndash;${dateIn}: cheapest found was $${price} CAD (via ${source}) &mdash; no alert-worthy deal this time.`;

  const priceBlock = note
    ? ""
    : `<tr>
          <td style="padding:22px 8px 0 8px; font-family:Arial, Helvetica, sans-serif;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td>
                  <span style="font-family:Georgia, serif; font-size:40px; color:#1c1a17; font-weight:bold;">$${price}</span>
                  <span style="font-size:15px; color:#8a8172;">&nbsp;CAD</span>
                </td>
                <td align="right">${badge}</td>
              </tr>
            </table>
          </td>
        </tr>`;

  const cta = isDeal
    ? `<tr>
        <td style="padding:28px 8px 0 8px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0">
            <tr>
              <td style="background-color:#1c1a17; border-radius:4px;">
                <a href="https://www.google.com/travel/flights?q=Flights%20from%20${origin}%20to%20${destination}%20on%20${dateOut}%20through%20${dateIn}"
                   style="display:inline-block; padding:13px 28px; font-family:Arial, Helvetica, sans-serif; font-size:14px; font-weight:bold; color:#f7f4ee; text-decoration:none; letter-spacing:0.3px;">
                  View these dates on Google Flights
                </a>
              </td>
            </tr>
          </table>
        </td>
      </tr>`
    : "";

  const rawBlock = rawOffer
    ? `<tr>
        <td style="padding:22px 8px 0 8px; font-family:Arial, Helvetica, sans-serif;">
          <details>
            <summary style="cursor:pointer; font-size:11px; color:#8a8172; letter-spacing:1px; text-transform:uppercase;">Full SerpApi flight data</summary>
            <pre style="margin:10px 0 0 0; padding:12px; background-color:#f0ece2; border-radius:4px; font-size:11px; line-height:1.5; color:#5a5346; white-space:pre-wrap; word-break:break-word;">${escapeHtml(JSON.stringify(rawOffer, null, 2))}</pre>
          </details>
        </td>
      </tr>`
    : "";

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"></head>
<body style="margin:0; padding:0; background-color:#f7f4ee;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f7f4ee;">
  <tr>
    <td align="center" style="padding:40px 16px;">
      <table role="presentation" width="580" cellpadding="0" cellspacing="0" border="0" style="width:580px; max-width:580px;">
        <tr>
          <td style="padding:0 8px 10px 8px; font-family:Arial, Helvetica, sans-serif; color:#8a8172; font-size:11px; letter-spacing:2px; text-transform:uppercase;">
            ${isDeal ? "Flight Deal" : "Search Report"}
          </td>
        </tr>
        <tr>
          <td style="padding:0 8px 4px 8px; font-family:Georgia, 'Times New Roman', serif; color:#1c1a17; font-size:28px; line-height:1.3; font-weight:normal;">
            ${jobLabel}
          </td>
        </tr>
        <tr>
          <td style="padding:14px 8px 18px 8px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="font-family:Georgia, serif; font-size:18px; color:#1c1a17; font-weight:bold;">${origin}</td>
                <td style="padding:0 10px; font-family:Arial, Helvetica, sans-serif; color:#b0a893; font-size:14px;">&middot;&middot;&middot;&middot;&middot;&middot; &#9992; &middot;&middot;&middot;&middot;&middot;&middot;</td>
                <td style="font-family:Georgia, serif; font-size:18px; color:#1c1a17; font-weight:bold;">${destination}</td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:0 8px; border-top:1px solid #e3ddce; font-size:0;">&nbsp;</td>
        </tr>
        ${priceBlock}
        <tr>
          <td style="padding:10px 8px 0 8px; font-family:Arial, Helvetica, sans-serif; color:#5a5346; font-size:15px; line-height:1.6;">
            ${prose}
          </td>
        </tr>
        <tr>
          <td style="padding:22px 8px 0 8px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #e3ddce; border-bottom:1px solid #e3ddce;">
              <tr>
                <td style="padding:12px 0; font-family:Arial, Helvetica, sans-serif; font-size:13px; color:#8a8172; width:33%;">Depart</td>
                <td style="padding:12px 0; font-family:Arial, Helvetica, sans-serif; font-size:13px; color:#8a8172; width:33%;">Return</td>
                <td style="padding:12px 0; font-family:Arial, Helvetica, sans-serif; font-size:13px; color:#8a8172; width:34%;">Source</td>
              </tr>
              <tr>
                <td style="padding:0 0 14px 0; font-family:Arial, Helvetica, sans-serif; font-size:15px; color:#1c1a17; font-weight:bold;">${dateOut}</td>
                <td style="padding:0 0 14px 0; font-family:Arial, Helvetica, sans-serif; font-size:15px; color:#1c1a17; font-weight:bold;">${dateIn}</td>
                <td style="padding:0 0 14px 0; font-family:Arial, Helvetica, sans-serif; font-size:15px; color:#1c1a17; font-weight:bold;">${source}</td>
              </tr>
            </table>
          </td>
        </tr>
        ${cta}
        ${rawBlock}
        <tr>
          <td style="padding:28px 8px 0 8px; font-family:Arial, Helvetica, sans-serif; color:#a39c8c; font-size:12px; line-height:1.6;">
            Tracked automatically by your personal flight deal watcher. Fares and availability can change quickly.
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;

  return { subject, html };
}

export async function sendAlert(env: Env, subject: string, html: string): Promise<void> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: ALERTS.fromEmail,
      to: ALERTS.toEmail,
      subject,
      html,
    }),
  });
  if (!res.ok) {
    throw new Error(`Resend request failed: ${res.status} ${await res.text()}`);
  }
}
