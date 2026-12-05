import type { Env } from "../env";
import { ALERTS } from "../config";

export interface AlertEmailFields {
  jobLabel: string;
  origin: string;
  destination: string;
  dateOut: string;
  dateIn: string;
  price?: number;
  isDeal: boolean;
  dealPct?: number;
  medianPrice?: number;
  note?: string;
  // Outbound leg's actual clock times, e.g. "2026-12-19 10:35".
  departureTime?: string;
  arrivalTime?: string;
  // Return leg's clock times -- only populated by callers that spent a
  // second SerpApi call (searchSerpApiReturnLeg) to resolve them. Omitted
  // entirely from the Return column when not provided.
  returnDepartureTime?: string;
  returnArrivalTime?: string;
  rawOffer?: unknown;
  // Absolute link to /u/<token>. Omitted for jobs that mail the owner
  // (hkgWatch, cxWatch): there is no watch row and nothing to unsubscribe from.
  unsubscribeUrl?: string;
  // True when the price came via the calendar-screening path
  // (CALENDAR_SCREENING_ENABLED) rather than a per-date-pair search. Shown in
  // the email so a fare can be traced to how it was found -- useful while the
  // flag is new and the two paths run side by side.
  screenedByCalendar?: boolean;
}

function escapeAttr(str: string): string {
  return escapeHtml(str).replace(/"/g, "&quot;");
}

export function escapeHtml(str: string): string {
  return str.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c] as string);
}

const WEEKDAY_DATE_FORMAT = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

function formatWeekdayDate(dateStr: string): string {
  return WEEKDAY_DATE_FORMAT.format(new Date(`${dateStr}T00:00:00Z`));
}

function formatClockTime(dateTimeStr: string | undefined): string | undefined {
  const match = dateTimeStr?.match(/(\d{2}):(\d{2})/);
  if (!match) return undefined;
  const hour24 = Number(match[1]);
  const period = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${match[2]} ${period}`;
}

// Two lines ("🛫 YVR 6:05 AM" / "🛬 YYZ 2:20 PM") for one leg. Returns "" when
// neither time is available.
function renderLegTimes(fromCode: string, toCode: string, departureTime: string | undefined, arrivalTime: string | undefined): string {
  const takeoff = formatClockTime(departureTime);
  const landing = formatClockTime(arrivalTime);
  if (!takeoff && !landing) return "";
  return `🛫 ${fromCode} ${takeoff ?? "&mdash;"}<br>🛬 ${toCode} ${landing ?? "&mdash;"}`;
}

export function renderAlertEmail(fields: AlertEmailFields): { subject: string; html: string } {
  const {
    jobLabel,
    origin,
    destination,
    dateOut,
    dateIn,
    price,
    isDeal,
    dealPct,
    medianPrice,
    note,
    departureTime,
    arrivalTime,
    returnDepartureTime,
    returnArrivalTime,
    rawOffer,
    unsubscribeUrl,
    screenedByCalendar,
  } = fields;

  const subject = note
    ? `Checked: ${jobLabel} — ${note}`
    : isDeal
      ? `${jobLabel}: $${price} CAD`
      : `Checked: ${jobLabel} ($${price} CAD)`;

  const departLegTimes = renderLegTimes(origin, destination, departureTime, arrivalTime);
  const returnLegTimes = renderLegTimes(destination, origin, returnDepartureTime, returnArrivalTime);
  const legTimesRow =
    departLegTimes || returnLegTimes
      ? `<tr>
          <td style="padding:6px 16px 14px 0; font-family:Arial, Helvetica, sans-serif; font-size:13px; color:#5a5346; line-height:1.6; vertical-align:top;">${departLegTimes}</td>
          <td style="padding:6px 0 14px 16px; font-family:Arial, Helvetica, sans-serif; font-size:13px; color:#5a5346; line-height:1.6; vertical-align:top; border-left:1px solid #e3ddce;">${returnLegTimes}</td>
        </tr>`
      : "";

  const badge =
    isDeal && dealPct !== undefined
      ? `<span style="display:inline-block; border:1px solid #1c1a17; color:#1c1a17; font-size:12px; font-weight:bold; letter-spacing:0.5px; padding:5px 10px; border-radius:3px;">${dealPct}% OFF USUAL</span>`
      : "";

  const prose = note
    ? note
    : isDeal
      ? `That's $${price} CAD &mdash; well below ${medianPrice !== undefined ? `the usual ~$${Math.round(medianPrice)} this route runs` : "anything this route normally runs"}.`
      : `Checked ${jobLabel} for ${dateOut}&ndash;${dateIn}: cheapest found was $${price} CAD &mdash; no alert-worthy deal this time.`;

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
            <summary style="cursor:pointer; font-size:11px; color:#8a8172; letter-spacing:1px; text-transform:uppercase;">Full flight data</summary>
            <pre style="margin:10px 0 0 0; padding:12px; background-color:#f0ece2; border-radius:4px; font-size:11px; line-height:1.5; color:#5a5346; white-space:pre-wrap; word-break:break-word;">${escapeHtml(JSON.stringify(rawOffer, null, 2))}</pre>
          </details>
        </td>
      </tr>`
    : "";

  // Only rendered when the caller supplies a link, so owner-facing jobs do not
  // show an Unsubscribe that points nowhere.
  const unsubscribeRow = unsubscribeUrl
    ? `<tr>
          <td style="padding:10px 8px 0 8px; font-family:Arial, Helvetica, sans-serif; font-size:12px;">
            <a href="${escapeAttr(unsubscribeUrl)}" style="color:#a39c8c; text-decoration:underline;">Unsubscribe</a>
          </td>
        </tr>`
    : "";

  // Option C, chosen 2026-12-05: a tinted pill on its own line in the footer,
  // below the message rather than beside the eyebrow.
  //
  // Uses the green chip trio already in the product (the admin page's Active
  // badge) rather than the Soft consumer mint, because this template is still
  // the cream/Georgia one -- mint would read as a foreign object until the
  // email is re-themed, at which point these three hexes become the mint set.
  const screenedRow = screenedByCalendar
    ? `<tr>
          <td style="padding:12px 8px 0 8px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="background-color:#e4f3e6; border-radius:12px; padding:5px 12px; font-family:Arial, Helvetica, sans-serif; font-size:11px; font-weight:bold; letter-spacing:0.5px; color:#1f7a33;">
                  <span style="color:#2fa84f;">&#9679;</span>&nbsp; Calendar screened
                </td>
              </tr>
            </table>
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
                <td style="padding:12px 16px 0 0; font-family:Arial, Helvetica, sans-serif; font-size:13px; color:#8a8172; width:50%; vertical-align:top; letter-spacing:0.5px;">DEPART</td>
                <td style="padding:12px 0 0 16px; font-family:Arial, Helvetica, sans-serif; font-size:13px; color:#8a8172; width:50%; vertical-align:top; letter-spacing:0.5px; border-left:1px solid #e3ddce;">RETURN</td>
              </tr>
              <tr>
                <td style="padding:2px 16px ${legTimesRow ? 0 : 14}px 0; font-family:Arial, Helvetica, sans-serif; font-size:15px; color:#1c1a17; font-weight:bold; vertical-align:top;">
                  ${formatWeekdayDate(dateOut)}
                </td>
                <td style="padding:2px 0 ${legTimesRow ? 0 : 14}px 16px; font-family:Arial, Helvetica, sans-serif; font-size:15px; color:#1c1a17; font-weight:bold; vertical-align:top; border-left:1px solid #e3ddce;">
                  ${formatWeekdayDate(dateIn)}
                </td>
              </tr>
              ${legTimesRow}
            </table>
          </td>
        </tr>
        ${cta}
        ${rawBlock}
        <tr>
          <td style="padding:28px 8px 0 8px; font-family:Arial, Helvetica, sans-serif; color:#a39c8c; font-size:12px; line-height:1.6;">
            Farewatch watches this route and emails <strong>only</strong> when a fare drops. Fares and availability change quickly.
          </td>
        </tr>
        ${screenedRow}
        ${unsubscribeRow}
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;

  return { subject, html };
}

export async function sendAlert(
  env: Env,
  subject: string,
  html: string,
  to: string = ALERTS.toEmail,
  bcc?: string | string[]
): Promise<void> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: ALERTS.fromEmail,
      to,
      ...(bcc ? { bcc } : {}),
      subject,
      html,
    }),
  });
  if (!res.ok) {
    throw new Error(`Resend request failed: ${res.status} ${await res.text()}`);
  }
}
