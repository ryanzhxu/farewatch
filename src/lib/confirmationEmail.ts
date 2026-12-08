import { ALERTS } from "../config";
import { WORDMARK_PX } from "./brand";
import { escapeHtml, EMAIL_COLOURS as C, EMAIL_FONT as FONT } from "./email";
import { cityForIata } from "./airportSearch";
import { formatMoney, toCurrency } from "./currency";

/**
 * The one email a subscriber gets before a fare ever drops.
 *
 * Design F-A, chosen 2026-12-07. Sent on APPROVAL, not on submission: at
 * submission nothing is watching yet, so "we're watching this" would be a
 * claim about a thing that had not happened. The form carries the submission
 * moment instead (the confirmation panel in subscribePage.ts).
 *
 * There is deliberately no "what happens next" paragraph and no frequency
 * promise -- Ryan cut both. The search read back IS the content.
 */
export interface ConfirmationEmailFields {
  origin: string;
  destination: string;
  departStart: string;
  departEnd: string;
  tripType: "return" | "one_way";
  /** Null on a one-way, which has no length to state. */
  tripLengthMin?: number | null;
  tripLengthMax?: number | null;
  maxPriceCad: number;
  currency?: string;
  unsubscribeUrl?: string;
  /** Both or neither: a link with no code, or a code with no page to type it
   *  into, each send someone to a dead end. */
  editUrl?: string;
  passcode?: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
                "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const parts = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  return { day: d.getUTCDate(), month: MONTHS[d.getUTCMonth()], year: d.getUTCFullYear() };
};

const short = (iso: string) => {
  const { day, month } = parts(iso);
  return `${day} ${month}`;
};

/**
 * The year is said once when both ends share it and twice when they do not --
 * "1 Mar – 29 May 2027" reads naturally, "20 Dec – 10 Jan 2028" would be a
 * lie about when the trip starts.
 */
function departWindow(from: string, to: string): string {
  const a = parts(from);
  const b = parts(to);
  return a.year === b.year
    ? `${short(from)} &ndash; ${short(to)} ${b.year}`
    : `${short(from)} ${a.year} &ndash; ${short(to)} ${b.year}`;
}

/** "14 nights, ± 3" from the min/max the watch actually stores. */
function tripLength(min: number, max: number): string {
  const nights = Math.round((min + max) / 2);
  const flex = Math.round((max - min) / 2);
  const label = `${nights} night${nights === 1 ? "" : "s"}`;
  return flex > 0 ? `${label}, &plusmn; ${flex}` : label;
}

function summaryRows(f: ConfirmationEmailFields): [string, string][] {
  const rows: [string, string][] = [
    ["Route", `${escapeHtml(cityForIata(f.origin))} &rarr; ${escapeHtml(cityForIata(f.destination))}`],
    ["Depart", departWindow(f.departStart, f.departEnd)],
  ];
  if (f.tripType !== "one_way" && f.tripLengthMin != null && f.tripLengthMax != null) {
    rows.push(["Trip", tripLength(f.tripLengthMin, f.tripLengthMax)]);
  }
  rows.push(["Tell me under", formatMoney(f.maxPriceCad, toCurrency(f.currency))]);
  return rows;
}

export function renderConfirmationEmail(
  fields: ConfirmationEmailFields
): { subject: string; html: string } {
  const { destination, departStart, departEnd, unsubscribeUrl, editUrl, passcode } = fields;
  const canEdit = Boolean(editUrl && passcode);

  // Short and to the point, like the fare subjects: what it is, where, when.
  const subject = `Now watching: ${cityForIata(destination)} · ${short(departStart)}–${short(departEnd)}`;

  const rows = summaryRows(fields)
    .map(
      ([name, value]) => `
              <tr>
                <td style="padding:7px 0; font-family:${FONT}; font-size:13px; color:${C.muted}; width:120px;">${name}</td>
                <td style="padding:7px 0; font-family:${FONT}; font-size:13px; color:${C.ink}; font-weight:bold;">${value}</td>
              </tr>`
    )
    .join("");

  // Mirrors the alert footer so both emails end the same way: design P-A,
  // Edit first because this is the one email sent before anything has
  // happened, and changing the search is the only action it can offer.
  const link = (href: string, label: string) =>
    `<a href="${escapeHtml(href)}" style="color:${C.muted}; text-decoration:underline;">${label}</a>`;
  const sep = `<span style="color:#C3CDD8;"> &middot; </span>`;
  const links = [
    canEdit ? link(editUrl!, "Edit search") : "",
    unsubscribeUrl ? link(unsubscribeUrl, "Unsubscribe") : "",
    link(`${ALERTS.publicBaseUrl}/privacy`, "Privacy"),
  ].filter(Boolean).join(sep);

  const footer = `
        <tr>
          <td style="padding:14px 8px 0 8px; font-family:${FONT}; font-size:12px;">
            ${links}
          </td>
        </tr>${canEdit ? `
        <tr>
          <td style="padding:6px 8px 0 8px; font-family:${FONT}; font-size:11px; color:#9AA8B8;">
            Editing asks for ${escapeHtml(passcode!)}
          </td>
        </tr>` : ""}`;

  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
</head>
<body style="margin:0; padding:0; background-color:${C.bg};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${C.bg};">
  <tr>
    <td align="center" style="padding:36px 16px;">
      <table role="presentation" width="580" cellpadding="0" cellspacing="0" border="0" style="width:100%; max-width:580px;">
        <tr>
          <td style="padding:0 8px 26px 8px; font-family:${FONT}; font-size:${WORDMARK_PX}px; font-weight:bold; letter-spacing:-0.2px;">
            <span style="color:${C.ink};">fare</span><span style="color:${C.mintInk};">watch</span>
          </td>
        </tr>
        <tr>
          <td style="padding:0 8px 8px 8px; font-family:${FONT}; color:${C.mintInk}; font-size:11px; letter-spacing:1.6px;">
            NOW WATCHING
          </td>
        </tr>
        <tr>
          <td style="padding:0 8px 22px 8px; font-family:${FONT}; color:${C.ink}; font-size:26px; line-height:1.2; font-weight:bold; letter-spacing:-0.5px;">
            We&rsquo;re watching this for you.
          </td>
        </tr>
        <tr>
          <td style="padding:0 8px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${C.bg}; border:1px solid ${C.rule}; border-radius:12px;">
              <tr><td style="padding:8px 16px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}
                </table>
              </td></tr>
            </table>
          </td>
        </tr>
        <tr>
          <td style="padding:22px 8px 0 8px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid ${C.rule};"><tr><td style="height:1px; line-height:1px;">&nbsp;</td></tr></table>
          </td>
        </tr>${footer}
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;

  return { subject, html };
}
