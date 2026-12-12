import type { Env } from "../env";
import { WORDMARK_PX } from "./brand";
import { ALERTS, ownerEmail } from "../config";
import { cityForIata } from "./airportSearch";
import { formatMoney, toCurrency } from "./currency";

export interface AlertEmailFields {
  jobLabel: string;
  origin: string;
  destination: string;
  dateOut: string;
  /** Absent on a one-way. Nothing about a return leg is rendered then. */
  dateIn?: string;
  price?: number;
  isDeal: boolean;
  medianPrice?: number;
  note?: string;
  /**
   * Show the flight link even when this is not a deal.
   *
   * A status report says "the cheapest was $812" and used to give no way to
   * go and look at it, which is the first thing anyone wants to do on
   * reading the number. Opt-in per search, because on a watch that reports
   * every sweep it is a link to a fare nobody wants.
   */
  alwaysLink?: boolean;
  /** What the fare is quoted in. Absent means CAD, which is what every
   *  watch was before currencies existed. */
  currency?: string;
  /** Design P-A. Both or neither -- see confirmationEmail.ts for why. */
  editUrl?: string;
  passcode?: string;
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
  // "FW-7F3A-21B4" -- client and search in one string, so a recipient
  // reporting a problem has a single thing to paste. Cosmetic: it resolves
  // nothing and authorises nothing.
  ref?: string;
  // Set ONLY when dateOut/dateIn bound the WINDOW that was searched rather
  // than a chosen itinerary -- the calendar screen priced every trip of this
  // many days inside those bounds and none cleared the cap, so there is no
  // itinerary to report. Without this the window rendered as the trip: a
  // client saw "DEPART Sat, Dec 26 / RETURN Thu, Jun 24" above a note reading
  // "for a 14-day trip", and the email contradicted itself.
  searchWindowTripDays?: number;
  // Fabricated sample from /run/test-email. Adds one footer line and changes
  // nothing else, so the preview exercises the real format rather than a
  // special one -- a preview of a layout production does not send is worse
  // than no preview. The line exists because an unmarked fake $299 deal in
  // your own inbox is indistinguishable from a real alert.
  preview?: boolean;
  // Option B, chosen 2026-12-06. Per LEG, not per itinerary: legs routinely
  // differ, and one itinerary-level "1 stop" would misstate an outbound
  // nonstop with a two-stop return. Undefined means "we do not know" -- a
  // screening report has no itinerary at all -- and renders nothing rather
  // than claiming zero.
  // Whole-journey elapsed time and the flights that make it up -- both come
  // straight from SerpApi (total_duration, the leg list). Design E-B.
  outboundTotalMinutes?: number;
  outboundFlightNumbers?: string[];
  returnTotalMinutes?: number;
  returnFlightNumbers?: string[];
  outboundStops?: number;
  outboundLayovers?: { code: string; minutes: number }[];
  returnStops?: number;
  returnLayovers?: { code: string; minutes: number }[];
}

function escapeAttr(str: string): string {
  return escapeHtml(str).replace(/"/g, "&quot;");
}

// Shared with confirmationEmail.ts so both emails cannot drift in palette or
// typeface. Kept as internal names here because every line below uses them.
export { C as EMAIL_COLOURS, FONT as EMAIL_FONT };

export function escapeHtml(str: string): string {
  return str.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c] as string);
}

// Soft consumer theme, approved 2026-12-05.
const C = {
  bg: "#EEF3F0",
  ink: "#10233F",
  muted: "#6B7C93",
  rule: "#DDE6E0",
  accent: "#0FBF8F",
  // Navy, not white, ON the mint fill. White on #0FBF8F is 2.37:1 and fails
  // WCAG AA; navy is 6.65:1. This is the CTA button and the deal badge, so it
  // is the most-clicked text in the product.
  onAccent: "#10233F",
  pillBg: "#DFF3EC",
  // Mint dark enough to be TEXT. The brand accent is 2.37:1 on white, which
  // fails WCAG AA; this is 6.10:1. The accent stays correct for fills.
  mintInk: "#097050",
  // Amber for a connection that is too tight or too long. 4.83:1 on the
  // email background, so it clears WCAG AA for normal text.
  warnInk: "#9A5B00",
  pillInk: "#0A7D5C",
};

// DM Sans is the brand face, but email cannot rely on a webfont: Gmail strips
// @font-face and Outlook's Word renderer ignores it outright. The @font-face
// below is progressive enhancement -- Apple Mail and iOS Mail honour it, and
// everyone else lands on a system sans of similar character. The design still
// reads correctly either way because the palette, spacing and shapes carry it,
// not the typeface.
const FONT = "'DM Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

// "26 Dec" -- no weekday, no year. The subject has about 35 characters before
// a phone truncates it, and the body carries the full weekday date already.
const SUBJECT_DATE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

/**
 * The trip's dates for a subject line: "26 Dec–5 Jan", or "14–28 Feb" when
 * both legs fall in the same month.
 *
 * Collapsing the repeated month is not cosmetic. "14 Feb–28 Feb" is four
 * characters longer than "14–28 Feb", and those four characters are the
 * difference between a status subject fitting a phone's preview and being
 * truncated mid-date -- which would hide the very thing this range is here
 * to show.
 *
 * Falls back to the departure date alone when the return is the same day, so
 * a degenerate trip length reads as one date rather than "14 Feb-14 Feb".
 */
function formatSubjectDates(dateOut: string, dateIn?: string): string {
  const out = SUBJECT_DATE_FORMAT.format(new Date(`${dateOut}T00:00:00Z`));
  // A one-way is named, not left to be inferred from a missing second date.
  if (!dateIn) return `${out}, one way`;
  if (dateIn === dateOut) return out;

  const back = SUBJECT_DATE_FORMAT.format(new Date(`${dateIn}T00:00:00Z`));
  const sameMonth = dateOut.slice(0, 7) === dateIn.slice(0, 7);
  // "26 Dec" -> "26"; en-GB short format is always "<day> <month>".
  return sameMonth ? `${out.split(" ")[0]}–${back}` : `${out}–${back}`;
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

/** A layover length as a human reads it: "40m", "2h", "6h55". */
function formatLayoverMinutes(minutes: number): string {
  if (minutes <= 0) return "";
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}h` : `${h}h${String(m).padStart(2, "0")}`;
}

// A connection shorter than this is a scramble; longer than this is a chunk
// of the day gone. Both are worth flagging, and both get the same amber --
// the reader can see WHICH from the duration right next to it.
const TIGHT_LAYOVER_MINUTES = 60;
const LONG_LAYOVER_MINUTES = 240;

/**
 * Design L2: the duration goes in the text, and COLOUR alone says whether the
 * connection is tight or long.
 *
 * The tradeoff was raised and accepted: colour is lost in a plain-text part
 * and for a colour-blind reader. It degrades to "1 stop &middot; YXE 6h55",
 * which still carries the duration -- so the reader loses the judgement, not
 * the fact. L3 (adding the words "tight"/"long") is the upgrade if that ever
 * matters.
 *
 * Undefined stops is NOT zero stops. A calendar screening report has no
 * itinerary at all, and rendering "Nonstop" there would be an invention.
 */

/**
 * The detail line under the hairline: how long the whole thing takes, and
 * which flights. Design E-B -- the existing lines are untouched and this sits
 * below them, so a skimmer reading price and stops never has to look here.
 *
 * Elapsed time is written the way a timetable writes it: 8h35, never 515m and
 * never 8h35m. formatLayoverMinutes already does exactly that, and reusing it
 * keeps a layover and a journey reading alike.
 */
function renderDetail(totalMinutes?: number, flightNumbers?: string[]): string {
  const parts = [
    totalMinutes && totalMinutes > 0 ? `${formatLayoverMinutes(totalMinutes)} total` : "",
    // Escaped individually, then joined: escaping the joined string would
    // turn the separator's own & into &amp;.
    (flightNumbers ?? []).length ? flightNumbers!.map(escapeHtml).join(" &middot; ") : "",
  ].filter(Boolean);
  // No early return for the empty case: mapping an empty list already gives
  // the empty string, and hasDetailRow reads that as "no row".
  return parts.map((line) => `<div>${line}</div>`).join("");
}

function renderStops(
  stops: number | undefined,
  layovers: { code: string; minutes: number }[] | undefined
): { text: string; colour: string } {
  if (stops === undefined) return { text: "", colour: C.mintInk };
  if (stops === 0) return { text: "Nonstop", colour: C.mintInk };

  const list = layovers ?? [];
  // The CITY, not the airport code, for the same reason the subject says
  // "Toronto" rather than "YYZ": the recipients are friends, not aviation
  // people, and "YXE" tells them nothing about whether a six-hour sit is
  // somewhere they would mind being. Falls back to the code when the airport
  // is outside the dataset.
  const where = list
    .map((l) => [cityForIata(l.code), formatLayoverMinutes(l.minutes)].filter(Boolean).join(" "))
    .filter(Boolean)
    .join(", ");
  const label = `${stops} stop${stops === 1 ? "" : "s"}`;

  // The WORST connection decides the colour: a 40-minute scramble is still a
  // scramble even when the other sit is comfortable.
  const durations = list.map((l) => l.minutes).filter((m) => m > 0);
  const flagged = durations.some((m) => m < TIGHT_LAYOVER_MINUTES || m >= LONG_LAYOVER_MINUTES);

  return {
    text: where ? `${label} &middot; ${where}` : label,
    colour: flagged ? C.warnInk : C.mintInk,
  };
}

export function renderAlertEmail(fields: AlertEmailFields): { subject: string; html: string } {
  const {
    alwaysLink,
    currency: quoteCurrency,
    editUrl,
    passcode,
    jobLabel,
    origin,
    destination,
    dateOut,
    dateIn,
    price,
    isDeal,
    medianPrice,
    note,
    departureTime,
    arrivalTime,
    returnDepartureTime,
    returnArrivalTime,
    rawOffer,
    unsubscribeUrl,
    screenedByCalendar,
    ref,
    searchWindowTripDays,
    preview,
    outboundTotalMinutes,
    outboundFlightNumbers,
    returnTotalMinutes,
    returnFlightNumbers,
    outboundStops,
    outboundLayovers,
    returnStops,
    returnLayovers,
  } = fields;

  // Built from structured fields only -- never from `note`. Inlining the note
  // produced 183-character subjects, and a phone shows about 35: the reader
  // got "Checked: YVR to YYZ — Screened 1 da…", which says nothing. The detail
  // belongs in the body, where it already is.
  //
  // Price first, because the price is the only thing that decides whether the
  // email gets opened, and it must survive truncation. Then the destination
  // CITY -- the recipients are friends, not aviation people, and YYZ means
  // nothing to them -- then both trip dates. Origin is deliberately absent:
  // it is constant for a given search and already the first thing in the body.
  // "CAD" is gone too; everything this app quotes is CAD, and the body says so.
  //
  // The dates carry the return leg as well as the departure, because trip
  // LENGTH is what distinguishes two watches on the same route -- a 10-day and
  // a 17-day window over YVR-YYZ produced identical subjects without it.
  // A screening report's dates are a window, not a trip, so naming them would
  // claim an itinerary that does not exist. The trip LENGTH is the honest and
  // more useful thing anyway -- it is what tells two watches on one route apart.
  const shortDates =
    searchWindowTripDays !== undefined
      ? `${searchWindowTripDays}-day trip`
      : formatSubjectDates(dateOut, dateIn);
  const where = cityForIata(destination);
  const subject =
    price !== undefined
      ? `${isDeal ? "" : "Checked: "}$${price} to ${where} · ${shortDates}`
      : // "No flights:" rather than "Checked: ... · no flights": it says the
        // same thing in 14 fewer characters, which is what makes room for the
        // dates here, and a reader can tell at a glance this is not a deal.
        `No flights: ${where} · ${shortDates}`;

  // Under a window the two dates are the bounds searched, so DEPART/RETURN
  // would be a false statement about an itinerary nobody chose.
  const dateLabels = searchWindowTripDays !== undefined ? ["EARLIEST", "LATEST"] : ["DEPART", "RETURN"];

  // On a one-way the second column is removed rather than left blank: an
  // empty cell under a RETURN heading describes a leg that does not exist.
  const hasReturn = Boolean(dateIn);

  // The headline names cities, matching the subject, with the IATA codes kept
  // on a second muted line. The codes cannot be dropped: a nearby-city watch
  // searches several airports that share one city name, so the city alone
  // cannot say which airport the fare is actually from.
  //
  // Both lines are built below, inside the template. Keep rationale like this
  // OUT of the emitted HTML -- an earlier draft put it in an HTML comment and
  // every email shipped with it, which the cross-contamination smoke test
  // caught by finding another watch's airport code in a client's email.

  const departStops = renderStops(outboundStops, outboundLayovers);
  const returnStops_ = renderStops(returnStops, returnLayovers);

  const hasStopsRow = Boolean(departStops.text || returnStops_.text);

  const departDetail = renderDetail(outboundTotalMinutes, outboundFlightNumbers);
  const returnDetail = renderDetail(returnTotalMinutes, returnFlightNumbers);
  const hasDetailRow = Boolean(departDetail || returnDetail);

  const departLegTimes = renderLegTimes(origin, destination, departureTime, arrivalTime);
  const returnLegTimes = renderLegTimes(destination, origin, returnDepartureTime, returnArrivalTime);
  const legTimesRow =
    departLegTimes || returnLegTimes
      ? `<tr>
          <td style="padding:6px 16px ${hasStopsRow ? 2 : 14}px 0; font-family:${FONT}; font-size:13px; color:${C.muted}; line-height:1.6; vertical-align:top;">${departLegTimes}</td>
          ${hasReturn ? `<td style="padding:6px 0 ${hasStopsRow ? 2 : 14}px 16px; font-family:${FONT}; font-size:13px; color:${C.muted}; line-height:1.6; vertical-align:top; border-left:1px solid ${C.rule};">${returnLegTimes}</td>` : ""}
        </tr>`
      : "";

  // One place decides how money is written, so the price block, the prose and
  // the subject cannot disagree about which currency a number is in.
  const code = toCurrency(quoteCurrency);
  const money = (amount: number) => formatMoney(Math.round(amount), code);

  const prose = note
    ? note
    : isDeal
      ? `Well below ${medianPrice !== undefined ? `the usual ~${money(medianPrice)} this route runs` : "anything this route normally runs"}.`
      : `Checked ${jobLabel} for ${dateOut}${dateIn ? `&ndash;${dateIn}` : " one way"}: cheapest found was ${money(price ?? 0)} &mdash; no alert-worthy deal this time.`;

  // Gated on the PRICE, not on `note`. Keying it off the note meant a
  // screening report put "$900" in the subject and then showed no price
  // anywhere in the body -- the reader saw a number in their inbox list and
  // could not find it in the email. A note explains a price; it does not
  // replace one.
  const priceBlock = price === undefined
    ? ""
    : `<tr>
          <td style="padding:20px 8px 0 8px; font-family:${FONT};">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="vertical-align:middle;">
                  <span style="font-family:${FONT}; font-size:34px; color:${C.ink}; font-weight:bold; letter-spacing:-0.5px;">$${price}</span>
                  <span style="font-family:${FONT}; font-size:13px; color:${C.muted};">&nbsp;${code}</span>
                </td>
              </tr>
            </table>
          </td>
        </tr>`;

  // A screened sweep that found nothing has no itinerary: its "dates" are the
  // window that was searched, so linking them as a departure and a return
  // would offer a 180-day trip nobody asked for. searchWindowTripDays is
  // exactly the flag for that case.
  const hasItinerary = searchWindowTripDays === undefined;
  const cta = isDeal || (alwaysLink && hasItinerary)
    ? `<tr>
        <td style="padding:26px 8px 0 8px;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0">
            <tr>
              <td style="background-color:${C.accent}; border-radius:999px;">
                <a href="https://www.google.com/travel/flights?q=Flights%20from%20${origin}%20to%20${destination}%20on%20${dateOut}${dateIn ? `%20through%20${dateIn}` : ""}"
                   style="display:inline-block; padding:14px 28px; font-family:${FONT}; font-size:14px; font-weight:bold; color:${C.onAccent}; text-decoration:none;">
                  Check this fare
                </a>
              </td>
            </tr>
          </table>
        </td>
      </tr>`
    : "";

  const rawBlock = rawOffer
    ? `<tr>
        <td style="padding:22px 8px 0 8px; font-family:${FONT};">
          <details>
            <summary style="cursor:pointer; font-size:11px; color:${C.muted}; letter-spacing:1px; text-transform:uppercase;">Full flight data</summary>
            <pre style="margin:10px 0 0 0; padding:12px; background-color:#FFFFFF; border:1px solid ${C.rule}; border-radius:12px; font-size:11px; line-height:1.5; color:${C.muted}; white-space:pre-wrap; word-break:break-word;">${escapeHtml(JSON.stringify(rawOffer, null, 2))}</pre>
          </details>
        </td>
      </tr>`
    : "";

  // Only rendered when the caller supplies a link, so owner-facing jobs do not
  // show an Unsubscribe that points nowhere.
  // The reference sits on the same line as the unsubscribe link, pushed to
  // the far right: findable when someone needs to quote it, never read first.
  const refCell = ref
    ? `<td align="right" style="font-family:${FONT}; font-size:10px; color:#9AA8B8; letter-spacing:0.4px; white-space:nowrap; padding-left:12px;">${escapeHtml(ref)}</td>`
    : "";
  // Design P-A: Edit sits beside Unsubscribe and the code goes beneath, so a
  // reader who wants to change something never has to find another email.
  const canEdit = Boolean(editUrl && passcode);
  const footerLink = (href: string, label: string) =>
    `<a href="${escapeAttr(href)}" style="color:${C.muted}; text-decoration:underline;">${label}</a>`;
  const footerLinks = [
    canEdit ? footerLink(editUrl!, "Edit search") : "",
    footerLink(unsubscribeUrl ?? "", "Unsubscribe"),
    footerLink(`${ALERTS.publicBaseUrl}/privacy`, "Privacy"),
  ].filter(Boolean).join(`<span style="color:#C3CDD8;"> &middot; </span>`);

  const passcodeRow = canEdit
    ? `<tr>
          <td style="padding:6px 8px 0 8px; font-family:${FONT}; font-size:10px; color:#9AA8B8;">
            Editing asks for ${escapeHtml(passcode!)}
          </td>
        </tr>`
    : "";

  const unsubscribeRow = unsubscribeUrl || ref
    ? `<tr>
          <td style="padding:12px 8px 0 8px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
              <td style="font-family:${FONT}; font-size:12px; width:100%;">${
                unsubscribeUrl ? footerLinks : "&nbsp;"
              }</td>
              ${refCell}
            </tr></table>
          </td>
        </tr>${passcodeRow}`
    : "";

  // Option C, chosen 2026-12-05: a tinted pill on its own line in the footer,
  // below the message rather than beside the eyebrow. A one-cell table rather
  // than a styled span, because Outlook ignores padding on inline elements.
  const screenedRow = screenedByCalendar
    ? `<tr>
          <td style="padding:14px 8px 0 8px;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td style="background-color:${C.pillBg}; border-radius:999px; padding:6px 13px; font-family:${FONT}; font-size:11px; font-weight:bold; letter-spacing:0.4px; color:${C.pillInk};">
                  <span style="color:${C.mintInk};">&#9679;</span>&nbsp; Calendar screened
                </td>
              </tr>
            </table>
          </td>
        </tr>`
    : "";

  const previewRow = preview
    ? `<tr>
          <td style="padding:14px 8px 0 8px; font-family:${FONT}; font-size:11px; color:${C.muted}; letter-spacing:0.3px;">
            Preview &mdash; sample data, not a real fare.
          </td>
        </tr>`
    : "";

  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  @font-face {
    font-family: 'DM Sans';
    font-style: normal;
    font-weight: 400 700;
    src: url(https://fonts.gstatic.com/s/dmsans/v15/rP2tp2ywxg089UriCZa4ET-DOIc.woff2) format('woff2');
  }
</style>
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
            ${isDeal ? "Flight Deal" : "Search Report"}
          </td>
        </tr>
        <tr>
          <td style="padding:0 8px 4px 8px; font-family:${FONT}; color:${C.ink}; font-size:28px; line-height:1.2; font-weight:bold; letter-spacing:-0.5px;">
            ${escapeHtml(cityForIata(origin))} <span style="color:${C.muted}; font-weight:normal; font-size:20px;">&rarr;</span> ${escapeHtml(cityForIata(destination))}
          </td>
        </tr>
        <tr>
          <td style="padding:0 8px 16px 8px; font-family:${FONT}; color:${C.muted}; font-size:13px; letter-spacing:1.2px;">
            ${origin} &rarr; ${destination}
          </td>
        </tr>
        <tr>
          <td style="padding:0 8px; border-top:1px solid ${C.rule}; font-size:0; line-height:0;">&nbsp;</td>
        </tr>
        ${priceBlock}
        <tr>
          <td style="padding:10px 8px 0 8px; font-family:${FONT}; color:${C.muted}; font-size:14px; line-height:1.6;">
            ${prose}
          </td>
        </tr>
        <tr>
          <td style="padding:22px 8px 0 8px;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid ${C.rule}; border-bottom:1px solid ${C.rule};">
              <tr>
                <td style="padding:12px 16px 0 0; font-family:${FONT}; font-size:11px; color:${C.muted}; width:${hasReturn ? "50%" : "100%"}; vertical-align:top; letter-spacing:1.2px;">${dateLabels[0]}</td>
                ${hasReturn ? `<td style="padding:12px 0 0 16px; font-family:${FONT}; font-size:11px; color:${C.muted}; width:50%; vertical-align:top; letter-spacing:1.2px; border-left:1px solid ${C.rule};">${dateLabels[1]}</td>` : ""}
              </tr>
              <tr>
                <td style="padding:2px 16px ${legTimesRow ? 0 : 14}px 0; font-family:${FONT}; font-size:15px; color:${C.ink}; font-weight:bold; vertical-align:top;">
                  ${formatWeekdayDate(dateOut)}
                </td>
                ${hasReturn ? `<td style="padding:2px 0 ${legTimesRow ? 0 : 14}px 16px; font-family:${FONT}; font-size:15px; color:${C.ink}; font-weight:bold; vertical-align:top; border-left:1px solid ${C.rule};">
                  ${formatWeekdayDate(dateIn!)}
                </td>` : ""}
              </tr>
              ${legTimesRow}
              ${
                hasStopsRow
                  ? `<tr>
          <td style="padding:0 16px ${hasDetailRow ? 10 : 14}px 0; font-family:${FONT}; font-size:12px; font-weight:bold; letter-spacing:0.3px; color:${departStops.colour}; vertical-align:top;">${departStops.text}</td>
          ${hasReturn ? `<td style="padding:0 0 ${hasDetailRow ? 10 : 14}px 16px; font-family:${FONT}; font-size:12px; font-weight:bold; letter-spacing:0.3px; color:${returnStops_.colour}; vertical-align:top; border-left:1px solid ${C.rule};">${returnStops_.text}</td>` : ""}
        </tr>`
                  : ""
              }${
                hasDetailRow
                  ? `<tr>
          <td style="padding:0 16px 14px 0; font-family:${FONT}; font-size:11px; color:#9AA8B8; line-height:1.6; vertical-align:top; border-top:1px solid ${C.rule};"><div style="height:9px; line-height:9px;">&nbsp;</div>${departDetail}</td>
          ${hasReturn ? `<td style="padding:0 0 14px 16px; font-family:${FONT}; font-size:11px; color:#9AA8B8; line-height:1.6; vertical-align:top; border-top:1px solid ${C.rule}; border-left:1px solid ${C.rule};"><div style="height:9px; line-height:9px;">&nbsp;</div>${returnDetail}</td>` : ""}
        </tr>`
                  : ""
              }
            </table>
          </td>
        </tr>
        ${cta}
        ${rawBlock}
        <tr>
          <td style="padding:30px 8px 0 8px; font-family:${FONT}; color:${C.muted}; font-size:12px; line-height:1.6;">
            Farewatch watches this route and emails <strong>only</strong> when a fare drops.
          </td>
        </tr>
        ${screenedRow}
        ${previewRow}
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
  to?: string,
  bcc?: string | string[]
): Promise<void> {
  const recipient = to ?? ownerEmail(env);
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: ALERTS.fromEmail,
      to: recipient,
      ...(bcc ? { bcc } : {}),
      subject,
      html,
    }),
  });
  if (!res.ok) {
    throw new Error(`Resend request failed: ${res.status} ${await res.text()}`);
  }
}
