import { SUPPORTED_CURRENCIES, DEFAULT_CURRENCY } from "../lib/currency";
import { WORDMARK_PX, WORDMARK_DOT_PX } from "../lib/brand";
import type { TickerDeal } from "../lib/showcaseDeals";

/**
 * Public subscribe page, Soft consumer theme (approved 2026-12-05).
 *
 * Live at the root of farewatch.ryanxu.dev. The two conditions Ryan set on
 * 2026-12-04 for launching it -- a deletion path and a privacy policy -- are
 * both met: /u/<token> erases on one press, and /privacy says what is kept.
 * There is still no double opt-in and no Turnstile; the submission endpoint
 * carries its own per-address limit instead.
 *
 * The scope meter is live and client-side only. It meters destinations and
 * trip lengths, NOT dates: with calendar screening a departure window costs
 * one call regardless of width, up to the measured 180-day engine limit.
 */
const CURRENCY_OPTIONS = SUPPORTED_CURRENCIES.map(
  (c) => `<option value="${c.code}"${c.code === DEFAULT_CURRENCY ? " selected" : ""}>${c.code}</option>`
).join("");

// Two rows, each the deal list once plus itself again, so the marquee can
// scroll exactly one copy's width (translateX(-50%)) and land back on an
// identical frame -- a single copy would jump at the loop point.
// The loop time scales with the number of deals so the speed on screen stays
// the same: about 94px a second, and half that on hover or tap.
const SECONDS_PER_DEAL = 2.5;

function renderTickerRow(deals: TickerDeal[], className: string): string {
  const pills = deals
    .map((d) => `<span class="pill"><span class="route">${d.originCity} &rarr; ${d.destinationCity}</span><span class="price">${d.priceLabel}</span></span>`)
    .join("");
  return `<div class="deal-ticker ${className}"><div class="track" style="animation-duration: ${deals.length * SECONDS_PER_DEAL}s">${pills}${pills}</div></div>`;
}

function renderTicker(tickerDeals: TickerDeal[]): string {
  if (tickerDeals.length === 0) return "";
  // Reversed on the bottom row purely so the two bands don't read as one
  // band mirrored -- same data, different order, opposite scroll direction.
  const reversed = [...tickerDeals].reverse();
  return renderTickerRow(tickerDeals, "top") + renderTickerRow(reversed, "bottom");
}

export function renderClassicSubscribePage(tickerDeals: TickerDeal[] = []): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/icon-180.png">
<meta name="theme-color" content="#EEF3F0">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Farewatch">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<title>Watch a route · Farewatch</title>
<meta name="description" content="Set a route and a price you'd pay. Farewatch emails you the moment a fare drops below it.">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Farewatch">
<meta property="og:url" content="https://farewatch.ryanxu.dev/">
<meta property="og:title" content="Farewatch — get told when your flight gets cheap">
<meta property="og:description" content="Set a route and a price you'd pay. Farewatch emails you the moment a fare drops below it.">
<meta property="og:image" content="https://farewatch.ryanxu.dev/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="Farewatch — get told when your flight gets cheap">
<meta name="twitter:description" content="Set a route and a price you'd pay. Farewatch emails you the moment a fare drops below it.">
<meta name="twitter:image" content="https://farewatch.ryanxu.dev/og-image.png">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='18' fill='%230FBF8F'/%3E%3Ctext x='32' y='43' font-family='DM Sans,Helvetica,Arial,sans-serif' font-size='30' font-weight='700' fill='white' text-anchor='middle'%3Efw%3C/text%3E%3C/svg%3E">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;700&display=swap" rel="stylesheet">
<style>
  :root {
    --bg: #EEF3F0; --surface: #FFFFFF; --ink: #10233F; --muted: #6B7C93;
    --rule: #DDE6E0; --accent: #0FBF8F;
    /* Navy ON mint: white is 2.37:1 and fails AA, navy is 6.65:1. */
    --accent-ink: #10233F;
    --tint: #DFF3EC; --tint-ink: #0A7D5C; --warn: #B4531F; --warn-bg: #FCEFE4;
    --mint-ink: #097050;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 40px 18px 64px; background: var(--bg); color: var(--ink);
    font-family: "DM Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    font-size: 14px;
  }
  /* Above the fixed ticker bands below -- z-index:auto static content still
     paints under a positioned element regardless of the latter's z-index, so
     the form needs its own stacking context to stay on top. */
  .col { max-width: 560px; margin: 0 auto; position: relative; z-index: 1; }
  .mast { display: flex; align-items: center; gap: 8px; margin-bottom: 32px; }
  .dot { width:${WORDMARK_DOT_PX}px; height:${WORDMARK_DOT_PX}px; border-radius:${WORDMARK_DOT_PX / 2}px; background: var(--accent); }
  .mast span { font-weight: 700; font-size: ${WORDMARK_PX}px; letter-spacing: -.2px; }
  .mast .w { color: var(--mint-ink); }
  h1 { font-size: 36px; line-height: 1.15; letter-spacing: -.8px; margin: 0 0 22px; }
  @media (max-width: 560px) { h1 { font-size: 28px; } body { padding-top: 28px; } }
  .lede { color: var(--muted); font-size: 15px; line-height: 1.5; margin: 0 0 26px; }
  /* Under the button, not above it: the promise is worth making at the moment
     the address is handed over, and worth nothing as a wall of text first. */
  .fineprint { color: var(--muted); font-size: 12px; line-height: 1.5;
               margin: 14px 2px 0; text-align: center; }
  .fineprint a { color: var(--mint-ink); }

  /* One spacing rule, applied by the container. The previous version mixed
     margin-top on labels with gap on rows, so a field inside a two-column row
     sat tighter than a standalone one and the form never matched the design. */
  form { background: var(--surface); border: 1px solid var(--rule); border-radius: 18px;
         padding: 24px 22px; display: flex; flex-direction: column; gap: 14px; }
  label { display: block; font-size: 12px; font-weight: 700; margin: 0; }
  input, select {
    font-family: inherit; font-size: 14px; width: 100%; margin-top: 6px;
    padding: 12px 14px; border: 1px solid var(--rule); border-radius: 12px;
    color: var(--ink); background: #fff; appearance: none; -webkit-appearance: none;
  }
  /* The caret the native appearance would have drawn, put back by hand so the
     select matches the inputs beside it rather than rendering as a system
     control at a different height. */
  select { background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='8'><path d='M1 1l5 5 5-5' fill='none' stroke='%236B7C93' stroke-width='2'/></svg>");
           background-repeat: no-repeat; background-position: right 14px center; padding-right: 34px; }
  input:focus, select:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--tint); }
  .row { display: flex; gap: 14px; }
  .row > div { flex: 1; min-width: 0; }
  @media (max-width: 480px) { .row { flex-direction: column; gap: 14px; } }
  /* Landing motion, option A. Each field rises 8px and fades in, 60ms apart,
     top to bottom, everything settled inside half a second -- a form that
     withholds its inputs for longer is one you cannot start typing into.

     The hidden state lives in the KEYFRAME, not in a base rule. If animations
     are unsupported or blocked, the fields render normally rather than
     sitting at opacity 0 forever. */
  @keyframes rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
  /* backwards, not both: the end keyframe already matches the resting style,
     so forwards-fill buys nothing but leaves every "form > *" element pinned
     to a (no-op) transform forever, which silently gives it its own stacking
     context. The autocomplete dropdown's z-index was getting trapped inside
     that context on the from/to row, so the trip-type toggle -- a later
     sibling row -- painted over it no matter how high the dropdown's z-index
     went. */
  h1, form > * { animation: rise .42s cubic-bezier(.2,.7,.3,1) backwards; }
  h1 { animation-delay: 0ms; }
  form > *:nth-child(1) { animation-delay: 60ms; }
  form > *:nth-child(2) { animation-delay: 120ms; }
  form > *:nth-child(3) { animation-delay: 180ms; }
  form > *:nth-child(4) { animation-delay: 240ms; }
  form > *:nth-child(5) { animation-delay: 300ms; }
  form > *:nth-child(n+6) { animation-delay: 360ms; }

  /* Motion sickness and vestibular disorders are real, and the browser
     already carries the answer. */
  @media (prefers-reduced-motion: reduce) {
    h1, form > * { animation: none; }
    .thumb, .seg, .collapsible { transition: none; }
    .deal-ticker .track { animation: none; }
  }

  /* One thumb that travels, rather than a highlight painted on whichever
     button is active -- that version vanished from one and reappeared on the
     other with nothing in between, so nothing connected the two states. The
     thumb is a sibling, not a child, because a child of the pressed button
     could not slide past its own edge. */
  .segs { display: flex; gap: 4px; padding: 4px; background: var(--rule);
          border-radius: 999px; position: relative; }
  .thumb { position: absolute; top: 4px; left: 4px; bottom: 4px;
           width: calc(50% - 6px); background: var(--ink); border-radius: 999px;
           transition: transform .28s cubic-bezier(.4,0,.2,1); }
  .segs.oneway .thumb { transform: translateX(calc(100% + 4px)); }
  .seg { flex: 1; padding: 9px 16px; font-family: inherit; font-size: 12px; font-weight: 700;
         color: var(--muted); background: none; border: 0; border-radius: 999px; cursor: pointer;
         position: relative; z-index: 1; transition: color .2s ease; }
  .seg.on { color: #fff; }

  /* Collapsed with max-height rather than display:none so the row has
     something to animate. The negative margin cancels the form's own 14px
     gap, which a zero-height flex item still earns. */
  .collapsible { overflow: hidden; max-height: 200px; opacity: 1;
                 transition: max-height .28s cubic-bezier(.4,0,.2,1),
                             opacity .2s ease, margin-bottom .28s cubic-bezier(.4,0,.2,1); }
  .collapsible.off { max-height: 0; opacity: 0; margin-bottom: -14px; }

  /* The form's own display:flex below is an author rule and outranks the
     browser's [hidden] { display: none }, so without this the form stays on
     screen with the confirmation sitting under it. */
  [hidden] { display: none !important; }

  /* The confirmation takes the form's place, so it wears the form's card. */
  .card { background: var(--surface); border: 1px solid var(--rule);
          border-radius: 18px; padding: 24px 22px; }
  .tick { width: 40px; height: 40px; border-radius: 999px; background: var(--tint);
          color: var(--tint-ink); font-size: 18px; font-weight: 700;
          display: flex; align-items: center; justify-content: center; }
  #confirm h2 { font-size: 22px; letter-spacing: -.4px; margin: 18px 0 8px; }
  #confirm .said { color: var(--muted); font-size: 13px; line-height: 1.5; margin: 0 0 18px; }
  .summary { background: var(--bg); border-radius: 12px; padding: 14px 16px;
             margin: 0 0 18px; display: grid; grid-template-columns: auto 1fr;
             gap: 10px 16px; font-size: 13px; }
  .summary dt { color: var(--muted); }
  .summary dd { margin: 0; font-weight: 700; }
  .again { background: none; border: 0; padding: 0; font-family: inherit;
           font-size: 13px; font-weight: 700; color: var(--mint-ink); cursor: pointer; }

  /* One control, two inputs: the border belongs to the wrapper so the pair
     reads as a single field rather than two that happen to touch. */
  .amount { display: flex; align-items: stretch; margin-top: 6px;
            border: 1px solid var(--rule); border-radius: 12px; background: #fff;
            overflow: hidden; }
  .amount:focus-within { outline: 2px solid var(--accent); outline-offset: 1px; }
  .amount input { border: 0; margin: 0; border-radius: 0; flex: 1; min-width: 0; }
  .amount input:focus { outline: none; }
  .amount select { border: 0; margin: 0; border-radius: 0; width: auto;
                   border-left: 1px solid var(--rule); background: #fff;
                   font-weight: 700; padding-right: 30px; }
  .amount select:focus { outline: none; }

  .hint { font-size: 11px; color: var(--muted); margin-top: 5px; }
  .hint.bad { color: var(--warn); font-weight: 700; }

  .ac { position: relative; }
  .ac-list { position: absolute; left: 0; right: 0; top: 100%; z-index: 5; background: var(--surface); border: 1px solid var(--rule); border-radius: 12px; margin-top: 4px; max-height: 240px; overflow-y: auto; display: none; box-shadow: 0 8px 24px rgba(16,35,63,.10); }
  .ac-list.open { display: block; }
  .ac-item { padding: 9px 12px; cursor: pointer; font-size: 13px; }
  .ac-item:hover, .ac-item.active { background: var(--tint); }
  .ac-item .flag { margin-right: 8px; }
  .ac-item .code { font-weight: 700; margin-right: 7px; }
  .ac-item .where { color: var(--muted); font-size: 12px; }
  .ac-empty { padding: 10px 12px; color: var(--muted); font-size: 12px; }

  .meter { margin-top: 14px; background: var(--tint); border: 1px solid var(--accent); border-radius: 16px; padding: 16px 18px; }
  .meter.over { background: var(--warn-bg); border-color: var(--warn); }
  .meter p { margin: 0 0 7px; font-size: 14px; line-height: 1.45; font-weight: 700; }
  .meter .sub { font-weight: 400; color: var(--muted); font-size: 13px; }
  .meter .up { color: var(--tint-ink); font-size: 12px; margin: 0; }

  /* The bare "input" rule above (appearance:none, full width, boxed) is built
     for text fields and would render a checkbox as an empty, invisible box --
     everything it touches has to be undone for this one input type. */
  .check { display: flex; align-items: center; gap: 9px; font-size: 13px; font-weight: 400; color: var(--ink); cursor: pointer; }
  .check input { appearance: auto; -webkit-appearance: auto; width: 16px; height: 16px; flex-shrink: 0; margin: 0; padding: 0; border: 0; border-radius: 0; background: none; }

  .cta { width: 100%; margin-top: 18px; border: 0; border-radius: 999px; background: var(--accent); color: var(--accent-ink); font-family: inherit; font-weight: 700; font-size: 14px; padding: 15px; cursor: pointer; }
  .cta[disabled] { opacity: .45; cursor: not-allowed; }
  .fine { font-size: 12px; color: var(--muted); line-height: 1.5; margin-top: 14px; }

  /* Background proof-of-life: real fares scrolling behind the form, in the
     body's own top/bottom padding so the card above never has to move for
     it. Fixed, not absolute -- it should stay put while the page scrolls,
     the way a watermark does. pointer-events:none so it never steals a tap
     meant for the form underneath; the slow-on-hover script below reads the
     pointer position instead. */
  .deal-ticker { position: fixed; left: 0; right: 0; height: 40px; overflow: hidden;
                 pointer-events: none; z-index: 0; opacity: .5; }
  .deal-ticker.top { top: 0; }
  .deal-ticker.bottom { bottom: 0; }
  .deal-ticker .track { position: absolute; top: 0; display: flex; align-items: center;
                         height: 100%; gap: 28px; white-space: nowrap; width: max-content;
                         animation: ticker linear infinite; }
  .deal-ticker.bottom .track { animation-direction: reverse; }
  .deal-ticker .pill { display: inline-flex; align-items: center; gap: 7px; font-size: 12px; font-weight: 700; }
  .deal-ticker .route { color: var(--muted); }
  .deal-ticker .price { color: var(--mint-ink); background: var(--tint); padding: 2px 9px; border-radius: 999px; }
  @keyframes ticker { from { transform: translateX(0); } to { transform: translateX(-50%); } }
</style>
</head>
<body>
${renderTicker(tickerDeals)}
<div class="col">
  <div class="mast"><span>fare<span class="w">watch</span></span></div>
  <h1>Get told when your flight gets cheap.</h1>

  <form id="f">
    <label>Email<input type="email" id="email" placeholder="you@example.com"></label>

    <div class="row">
      <div><label>Flying from</label><div class="ac"><input type="text" id="from" autocomplete="off" placeholder="City or airport"></div></div>
      <div><label>Flying to</label><div class="ac"><input type="text" id="to" autocomplete="off" placeholder="City or airport"></div></div>
    </div>

    <div class="segs" id="segs" role="group" aria-label="Trip type">
      <span class="thumb" aria-hidden="true"></span>
      <button type="button" class="seg on" id="segReturn">Return</button>
      <button type="button" class="seg" id="segOneWay">One way</button>
    </div>

    <div class="row">
      <div><label>Depart any time from<input type="date" id="d1" value="2027-03-01"></label></div>
      <div><label>…up to<input type="date" id="d2" value="2027-08-31"></label>
        <div class="hint" id="windowHint"></div></div>
    </div>

    <div class="row collapsible" id="lengthRow">
      <div><label>Trip length (nights)<input type="number" id="len" value="14" min="1" inputmode="numeric" pattern="[0-9]*"></label></div>
      <div><label>Give or take<select id="flex"><option value="0" selected>Exact dates</option><option value="1">± 1 night</option><option value="2">± 2 nights</option><option value="3">± 3 nights</option></select></label></div>
    </div>

    <!-- Design C-A: the currency is the amount's unit, inside the same
         control, rather than a second field asking a second question. -->
    <label>Tell me under
      <span class="amount">
        <input type="number" id="cap" value="900">
        <select id="currency" aria-label="Currency">${CURRENCY_OPTIONS}</select>
      </span></label>

    <label class="check"><input type="checkbox" id="everySearch"> Tell me after every check, not just the cheap ones</label>

    <p id="formMsg" style="display:none; margin:0 0 10px; padding:12px 14px; border-radius:10px; font-size:13px; line-height:1.5;"></p>
    <button class="cta" id="cta" type="submit">Request this watch</button>
  </form>

  <!-- Takes the form's place on success. A reset form looks exactly like one
       that never sent, which is the whole reason this exists. -->
  <div class="card" id="confirm" hidden>
    <div class="tick" aria-hidden="true">&#10003;</div>
    <h2>Request received</h2>
    <p class="said">You'll get an email once this search is approved.</p>
    <dl class="summary" id="confirmSummary"></dl>
    <button type="button" class="again" id="again">Request another search</button>
  </div>

  <p class="fineprint">Your email is used to send you fares and nothing else.
    <a href="/privacy">What we keep</a>.</p>
</div>

<script>
// Derived from the "trip length give or take" controls: the earliest return
// is the earliest departure plus the shortest trip, the latest return is the
// latest departure plus the longest.
function returnWindow(d1, d2, len, flex) {
  const shift = (iso, days) => {
    const d = new Date(iso + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  return [shift(d1, Math.max(1, len - flex)), shift(d2, len + flex)];
}

function showFormMessage(text, ok) {
  const el = document.getElementById("formMsg");
  el.textContent = text;
  el.style.display = "block";
  el.style.background = ok ? "#DFF3EC" : "#FBEEDC";
  el.style.color = ok ? "#097050" : "#9A5B00";
}

// Pure on purpose: the panel is worthless if it reads the search back wrongly,
// and a function that only touches its argument can be lifted out and tested.
function summaryRows(s) {
  const fmt = (iso) => {
    const d = new Date(iso + "T00:00:00Z");
    return d.getUTCDate() + " " + ["Jan","Feb","Mar","Apr","May","Jun",
      "Jul","Aug","Sep","Oct","Nov","Dec"][d.getUTCMonth()];
  };
  const year = (iso) => new Date(iso + "T00:00:00Z").getUTCFullYear();
  // The year is said once when both ends share it, and twice when they do not.
  const window = year(s.departStart) === year(s.departEnd)
    ? fmt(s.departStart) + " – " + fmt(s.departEnd) + " " + year(s.departEnd)
    : fmt(s.departStart) + " " + year(s.departStart) + " – " + fmt(s.departEnd) + " " + year(s.departEnd);

  const rows = [
    ["Route", s.origin + " → " + s.destination],
    ["Depart", window],
  ];
  // A one-way has no length, so saying one would describe a trip they did not
  // ask for -- the same rule the request body follows.
  if (s.tripType !== "one_way") {
    rows.push(["Trip", s.len + " night" + (s.len === 1 ? "" : "s") +
      (s.flex ? ", ± " + s.flex : "")]);
  }
  rows.push(["Tell me under", s.cap + " " + s.currency]);
  return rows;
}

function showConfirmation(state) {
  const dl = document.getElementById("confirmSummary");
  dl.textContent = "";
  for (const [name, value] of summaryRows(state)) {
    const dt = document.createElement("dt");
    dt.textContent = name;
    const dd = document.createElement("dd");
    dd.textContent = value;
    dl.append(dt, dd);
  }
  document.getElementById("f").hidden = true;
  document.getElementById("confirm").hidden = false;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// Back to a blank form rather than the one they just sent: a second search is
// a new search, and leaving the old values in invites an accidental duplicate.
document.getElementById("again").addEventListener("click", () => {
  document.getElementById("f").reset();
  document.getElementById("confirm").hidden = true;
  document.getElementById("f").hidden = false;
  update();
});

document.getElementById("f").addEventListener("submit", async (e) => {
  e.preventDefault();
  const cta = document.getElementById("cta");
  const val = (id) => document.getElementById(id).value.trim();
  const code = (id) => (document.getElementById(id).dataset.code || "").toUpperCase();

  const len = Number(val("len")) || 0;
  const flex = Number(val("flex")) || 0;
  const [returnStart, returnEnd] = returnWindow(val("d1"), val("d2"), len, flex);

  cta.disabled = true;
  try {
    const res = await fetch("/api/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: val("email"),
        origin: code("from"), destinations: [code("to")],
        tripType,
        departStart: val("d1"), departEnd: val("d2"),
        // A one-way has no return window. Sending the departure dates in its
        // place would be inventing a trip the person did not ask for.
        returnStart: tripType === "one_way" ? val("d1") : returnStart,
        returnEnd: tripType === "one_way" ? val("d2") : returnEnd,
        // The length the person actually asked for. Without it the date
        // windows admit every length between them, and a month-wide window
        // costs 39 checks a sweep instead of 5.
        tripLengthMin: tripType === "one_way" ? null : Math.max(1, len - flex),
        tripLengthMax: tripType === "one_way" ? null : len + flex,
        maxPriceCad: Number(val("cap")),
        currency: val("currency"),
        reportEverySearch: document.getElementById("everySearch").checked,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { showFormMessage(data.error || "Something went wrong. Please try again.", false); return; }
    showConfirmation({
      origin: code("from"), destination: code("to"),
      departStart: val("d1"), departEnd: val("d2"),
      tripType, len, flex, cap: Number(val("cap")), currency: val("currency"),
    });
  } catch {
    showFormMessage("Could not reach the server. Please try again.", false);
  } finally {
    cta.disabled = false;
  }
});

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const MAX_WINDOW_DAYS = 90;   // measured against the live engine 2026-12-03
// The only real multiplier on cost: a sweep costs roughly
// (2 x give-or-take + 1) calls. Three keeps the worst case at 7, inside the
// server's ceiling of 8, so no selection here can produce a request the
// server then refuses. Chosen 2026-12-12 over the previous 7: the wider
// range let one subscriber's worst case eat a third of the whole daily
// budget, which left room for only two such subscribers at once.
const MAX_GIVE_OR_TAKE = 3;

function attachPicker(input) {
  const box = input.closest(".ac");
  const list = document.createElement("div");
  list.className = "ac-list";
  box.appendChild(list);
  let items = [], active = -1, timer;
  const close = () => { list.classList.remove("open"); active = -1; };
  const choose = (a) => {
    input.value = (a.city || a.name) + " · " + a.iata;
    input.dataset.code = a.iata;
    input.dataset.city = a.city || a.name;
    close(); update();
  };
  // A flag from the ISO-3166 alpha-2 code: each letter maps to its regional
  // indicator symbol, 127397 above the ASCII capital. No extra data, no
  // request, and it degrades to nothing on a platform without the glyphs.
  function flagOf(cc) {
    if (!cc || cc.length !== 2) return "";
    return String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 127397 + c.charCodeAt(0)));
  }

  const paint = () => {
    list.innerHTML = items.length
      ? items.map((a, i) => '<div class="ac-item' + (i === active ? " active" : "") + '" data-i="' + i + '">' +
          '<span class="flag">' + flagOf(a.country) + '</span>' +
          '<span class="code">' + esc(a.iata) + '</span>' + esc(a.city || a.name) +
          '<div class="where">' + esc(a.name) + '</div></div>').join("")
      : '<div class="ac-empty">No airport matches that.</div>';
    list.classList.add("open");
  };
  input.addEventListener("input", () => {
    delete input.dataset.code; update();
    const q = input.value.trim();
    clearTimeout(timer);
    if (q.length < 1) return close();
    timer = setTimeout(async () => {
      const res = await fetch("/api/airports?q=" + encodeURIComponent(q));
      items = (await res.json()).airports || [];
      active = -1; paint();
    }, 140);
  });
  input.addEventListener("keydown", (e) => {
    if (!list.classList.contains("open")) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active = Math.max(0, Math.min(items.length - 1, active + (e.key === "ArrowDown" ? 1 : -1)));
      paint();
    } else if (e.key === "Enter" && active >= 0) { e.preventDefault(); choose(items[active]); }
    else if (e.key === "Escape") close();
  });
  list.addEventListener("mousedown", (e) => {
    const el = e.target.closest(".ac-item");
    if (el) { e.preventDefault(); choose(items[Number(el.dataset.i)]); }
  });
  input.addEventListener("blur", () => setTimeout(close, 120));
}

const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1;
const nice = (iso) => new Date(iso + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });

// Meters destinations x trip lengths. Dates are deliberately NOT metered: a
// calendar call covers the whole departure window for one search, so window
// width is free up to the 180-day engine limit. Metering dates would teach
// a cost model that is not true.
function update() {
  const from = document.getElementById("from");
  const to = document.getElementById("to");
  const d1 = document.getElementById("d1").value;
  const d2 = document.getElementById("d2").value;
  const len = Number(document.getElementById("len").value) || 0;
  const flex = Number(document.getElementById("flex").value) || 0;

  const span = d1 && d2 ? days(d1, d2) : 0;
  const tooWide = span > MAX_WINDOW_DAYS;
  const badOrder = span <= 0;
  const hint = document.getElementById("windowHint");
  hint.className = "hint" + (tooWide || badOrder ? " bad" : "");
  hint.textContent = !d1 || !d2 ? "" :
    badOrder ? "The second date must come after the first." :
    span + " days" + (tooWide ? " — the most we can watch in one go is " + MAX_WINDOW_DAYS : "");

  // The summary panel was removed at Ryan's request, so update() now only
  // validates. The date hint above carries the one message clamping cannot
  // prevent: an end date before the start.
  const over = tooWide || badOrder;

  document.getElementById("cta").disabled = over || !from.dataset.code || !to.dataset.code;
}

// Clamping beats explaining: with the second picker bounded to six months
// after the first, an over-long window is not selectable, so there is no
// error to word. The one case clamping cannot prevent -- an end date before
// the start -- still gets a message, because that is a real mistake.
// One way HIDES the trip-length pair rather than disabling it. A greyed
// field still asks to be read, and there is nothing to read here -- a one-way
// has no length. It is also the cheapest shape we can watch: the calendar
// engine prices a whole window in a single call when there is no return leg.
let tripType = "return";
function setTripType(next) {
  tripType = next;
  const oneWay = next === "one_way";
  document.getElementById("segReturn").className = "seg" + (oneWay ? "" : " on");
  document.getElementById("segOneWay").className = "seg" + (oneWay ? " on" : "");
  document.getElementById("segs").className = "segs" + (oneWay ? " oneway" : "");
  document.getElementById("lengthRow").className = "row collapsible" + (oneWay ? " off" : "");
  update();
}
document.getElementById("segReturn").addEventListener("click", () => setTripType("return"));
document.getElementById("segOneWay").addEventListener("click", () => setTripType("one_way"));

function clampWindow() {
  const d1 = document.getElementById("d1");
  const d2 = document.getElementById("d2");
  if (!d1.value) return;
  const start = new Date(d1.value + "T00:00:00Z");
  // MAX_WINDOW_DAYS is the INCLUSIVE span, so the last selectable day is
  // start + (span - 1). Adding the full span makes the window 181 days, which
  // splits into two calendar chunks and silently doubles the cost -- the
  // worst-case test caught exactly that.
  const latest = new Date(start.getTime() + (MAX_WINDOW_DAYS - 1) * 86400000);
  d2.min = d1.value;
  d2.max = latest.toISOString().slice(0, 10);
  if (d2.value && d2.value > d2.max) d2.value = d2.max;
}
document.getElementById("d1").addEventListener("change", () => { clampWindow(); update(); });
clampWindow();

attachPicker(document.getElementById("from"));
attachPicker(document.getElementById("to"));
// type="number" alone still lets some mobile keyboards (and paste) through
// with letters in the field -- inputmode/pattern only ask for a numeric
// keyboard, they don't enforce what lands in the value. Stripping on every
// keystroke is the part that actually blocks it, on every device.
const lenInput = document.getElementById("len");
lenInput.addEventListener("input", () => {
  const digitsOnly = lenInput.value.replace(/[^0-9]/g, "");
  if (digitsOnly !== lenInput.value) lenInput.value = digitsOnly;
});

for (const id of ["d1", "d2", "len", "flex"]) document.getElementById(id).addEventListener("input", update);
update();

// Hovering or tapping a fare band slows it to half speed, enough to read. The bands stay
// pointer-events:none, so this goes by where the pointer is, and ignores it
// when the form, the confirmation card or a link is on top.
// updatePlaybackRate keeps the current position; changing animation-duration
// would make the row jump.
const SLOW_RATE = 0.5;
const bands = [...document.querySelectorAll(".deal-ticker")];
let slowedBand;
function bandAt(e) {
  if (e.target.closest("form, .card, a")) return undefined;
  return bands.find((band) => {
    const box = band.getBoundingClientRect();
    return e.clientY >= box.top && e.clientY < box.bottom;
  });
}
function slowOnly(chosen) {
  if (chosen === slowedBand) return;
  slowedBand = chosen;
  for (const band of bands) {
    for (const animation of band.querySelector(".track").getAnimations()) {
      animation.updatePlaybackRate(band === chosen ? SLOW_RATE : 1);
    }
  }
}
document.addEventListener("pointermove", (e) => {
  if (e.pointerType === "mouse") slowOnly(bandAt(e));
});
document.documentElement.addEventListener("pointerleave", (e) => {
  if (e.pointerType === "mouse") slowOnly(undefined);
});
// A tap slows a band and a second tap, or a tap elsewhere, restores it. A
// scroll ends in pointercancel rather than pointerup, so it changes nothing.
document.addEventListener("pointerup", (e) => {
  if (e.pointerType === "mouse") return;
  const band = bandAt(e);
  slowOnly(band === slowedBand ? undefined : band);
});

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
</script>
</body>
</html>`;
}
