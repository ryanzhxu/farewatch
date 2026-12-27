import { SUPPORTED_CURRENCIES, DEFAULT_CURRENCY } from "../lib/currency";
import { WORDMARK_PX, WORDMARK_DOT_PX } from "../lib/brand";
import type { TickerDeal } from "../lib/showcaseDeals";

/**
 * Public subscribe page, design "B · Boarding pass" (approved 2026-12-27,
 * design/redesign-2026-12.md). Variant "b" of the A/B test in designSplit.ts;
 * the previous design is subscribePageClassic.ts.
 *
 * Live at the root of farewatch.ryanxu.dev. The two conditions Ryan set on
 * 2026-12-04 for launching it -- a deletion path and a privacy policy -- are
 * both met: /u/<token> erases on one press, and /privacy says what is kept.
 * There is still no double opt-in and no Turnstile; the submission endpoint
 * carries its own per-address limit instead.
 */
const CURRENCY_OPTIONS = SUPPORTED_CURRENCIES.map(
  (c) => `<option value="${c.code}"${c.code === DEFAULT_CURRENCY ? " selected" : ""}>${c.code}</option>`
).join("");

const SYMBOLS = JSON.stringify(Object.fromEntries(SUPPORTED_CURRENCIES.map((c) => [c.code, c.symbol])));

// Decoration only, hidden from screen readers. The script reprints it from the
// trip; this is what shows before it runs.
const BARCODE = [3, 1, 2, 4, 1, 1, 3, 2, 1, 4, 2, 1, 3, 1, 2, 2, 4, 1, 3, 1, 2, 3, 1, 4, 2, 1]
  .map((w) => `<i style="flex-grow:${w}"></i>`)
  .join("");

const FINEPRINT = `<p class="fineprint">Your email is used to send you fares and nothing else.
        <a href="/privacy">What we keep</a></p>`;

// One still line of the freshest fares: proof of life without a marquee.
function renderSeen(deals: TickerDeal[]): string {
  if (deals.length === 0) return "";
  const items = deals
    .slice(0, 3)
    .map((d) => `<span>${d.originCity} &rarr; ${d.destinationCity} ${d.priceLabel}</span>`)
    .join("");
  return `<p class="seen"><strong>Recently seen</strong>${items}</p>`;
}

export function renderSubscribePage(tickerDeals: TickerDeal[] = []): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/icon-180.png">
<meta name="theme-color" content="#F4F1E9">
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
    --paper: #F4F1E9; --card: #FBFAF6; --white: #FFFFFF; --ink: #121313; --muted: #6E6A60;
    /* edge and dash are decoration; line marks a control and holds 3:1. */
    --edge: #E2DDD0; --dash: #D3CDBE; --line: #8C877A;
    --lime: #F3FF7A; --mint: #0FBF8F; --mint-ink: #097050; --tint: #DFF3EC;
    --err: #A33A12; --err-bg: #FBEADF; --off-bg: #E7E3D8; --off-ink: #5F5B52;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 40px 24px 64px; background: var(--paper); color: var(--ink);
    font-family: "DM Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    font-size: 14px;
  }
  body::before {
    content: ""; position: fixed; inset: 0; pointer-events: none;
    background: radial-gradient(circle 380px at calc(100% - 80px) 40px, rgba(15,191,143,.25), transparent),
                radial-gradient(circle 350px at 50px 100%, rgba(243,255,122,.5), transparent);
  }
  .col { max-width: 1120px; margin: 0 auto; position: relative; }
  .mast { font-weight: 700; font-size: ${WORDMARK_PX}px; letter-spacing: -.2px; }
  .mast .w { color: var(--mint-ink); }
  h1 { font-size: 58px; line-height: 1.1; letter-spacing: -2px; margin: 44px 0 40px; text-align: center; }
  h2 { font-size: 24px; letter-spacing: -.4px; margin: 24px 0 10px; }
  [hidden] { display: none !important; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

  /* The pass. No overflow:hidden -- it would clip the airport list. */
  .pass { display: grid; grid-template-columns: minmax(0, 1fr) 332px; position: relative;
          background: var(--card); border: 1px solid var(--edge); border-radius: 28px;
          box-shadow: 0 24px 60px rgba(18,19,19,.09); }
  .head { grid-column: 1 / -1; display: grid; grid-template-columns: minmax(0, 1fr) 332px;
          background: var(--ink); border-radius: 27px 27px 0 0; }
  .headmain { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap;
              gap: 0 12px; min-height: 56px; padding: 6px 40px 6px 32px; }
  .kicker { color: var(--lime); font-size: 13px; font-weight: 700; letter-spacing: 2px; text-transform: uppercase; }
  .main { padding: 24px 40px 32px 32px; min-width: 0; display: flex; flex-direction: column; gap: 16px; }
  .stub { padding: 24px 32px 0 38px; border-left: 2px dashed var(--dash); position: relative;
          display: flex; flex-direction: column; min-width: 0; }
  /* The punched notches at either end of the tear line. */
  .stub::before, .stub::after { content: ""; position: absolute; left: -17px; width: 32px; background: var(--paper); }
  .stub::before { top: -16px; height: 32px; border-radius: 50%; }
  .stub::after { bottom: -1px; height: 16px; border-radius: 16px 16px 0 0; }

  /* Return / One way. The thumb is a sibling of both buttons so it can travel. */
  .segs { display: flex; position: relative; width: 168px; height: 44px;
          border: 1px solid #5A5A56; border-radius: 999px; }
  .thumb { position: absolute; top: 3px; left: 3px; bottom: 3px; width: calc(50% - 3px);
           background: var(--lime); border-radius: 999px;
           transition: transform .28s cubic-bezier(.4,0,.2,1); }
  .segs.oneway .thumb { transform: translateX(100%); }
  .seg { flex: 1; font-family: inherit; font-size: 13px; font-weight: 700; color: #D9D5C8;
         background: none; border: 0; border-radius: 999px; cursor: pointer; position: relative;
         transition: color .2s ease; }
  .seg.on { color: var(--ink); }
  .seg:focus-visible { outline: 2px solid var(--lime); outline-offset: 3px; }

  label, .lab { display: block; font-size: 12px; font-weight: 700; color: var(--muted); }
  input, select {
    font-family: inherit; font-size: 14px; color: var(--ink); width: 100%; height: 46px; min-width: 0;
    margin-top: 6px; padding: 0 14px; border: 1px solid var(--line); border-radius: 12px;
    background-color: var(--white); appearance: none; -webkit-appearance: none;
  }
  input::placeholder { color: var(--muted); opacity: 1; }
  input[type=date] { padding: 0 10px; }
  select { padding-right: 32px; background-repeat: no-repeat; background-position: right 12px center;
    background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='8'><path d='M1 1l5 5 5-5' fill='none' stroke='%236E6A60' stroke-width='2'/></svg>"); }
  input:focus-visible, select:focus-visible, .cta:focus-visible, .again:focus-visible, a:focus-visible {
    outline: 2px solid var(--ink); outline-offset: 2px; }

  /* Route codes: the big code is output, the input under it is the control. */
  .route { display: grid; grid-template-columns: 208px 1fr 208px; }
  .end { min-width: 0; }
  .leg { align-self: start; margin-top: 56px; text-align: center; color: var(--line); white-space: nowrap; overflow: hidden; }
  .leg::before, .leg::after { content: ""; display: inline-block; width: 26%; margin: 0 10px 4px;
                              border-top: 2px dashed var(--dash); }
  .code { display: flex; align-items: center; height: 92px; font-size: 80px; font-weight: 700;
          letter-spacing: -3px; white-space: nowrap; cursor: text; }
  .code.empty { align-items: flex-end; gap: 8px; padding-bottom: 20px; }
  .code i { width: .44em; height: 8px; border-radius: 4px; background: var(--line); }
  .route input { height: 44px; margin: 0; padding: 0 2px; border: 0; border-bottom: 1px solid var(--line);
                 border-radius: 0; background-color: transparent; }
  .route input:focus-visible { border-radius: 4px; border-bottom-color: transparent; }
  .city { color: var(--muted); }

  .ac { position: relative; }
  .ac-list { position: absolute; left: 0; top: 100%; z-index: 5; width: min(320px, calc(100vw - 48px));
             background: var(--white); border: 1px solid var(--line); border-radius: 12px; margin-top: 6px;
             padding: 4px; max-height: 280px; overflow-y: auto; display: none;
             box-shadow: 0 10px 28px rgba(18,19,19,.15); }
  .ac-list.open { display: block; }
  .ac-item { padding: 9px 10px; border-radius: 8px; cursor: pointer; font-size: 14px; }
  .ac-item:hover, .ac-item.active { background: var(--tint); }
  .ac-item .flag { margin-right: 8px; }
  .ac-item .code { display: inline; height: auto; font-size: 14px; letter-spacing: 0; margin-right: 8px; cursor: pointer; }
  .ac-item .where { color: var(--muted); font-size: 12px; margin-top: 3px; }
  .ac-empty { padding: 10px; color: var(--muted); font-size: 13px; }

  .trip { display: flex; }
  .dates { flex: 1 1 0; min-width: 0; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0 12px; align-content: start; }
  .hint { grid-column: 2; font-size: 12px; color: var(--muted); margin-top: 6px; min-height: 16px; }
  .hint.bad { grid-column: 1 / -1; color: var(--err); font-weight: 700; }
  .hint.bad::before, #formMsg::before { content: "!"; display: inline-block; width: 14px; height: 14px; margin-right: 6px;
             border-radius: 50%; background: var(--err); color: var(--white); font-size: 11px; line-height: 14px; text-align: center; }
  input[aria-invalid=true] { border: 2px solid var(--err); }
  .row { display: flex; gap: 12px; }
  .row > div { flex: 1; min-width: 0; }
  /* Collapsed by size rather than display:none so there is something to
     animate; visibility takes the hidden fields out of the tab order. The
     padding and matching negative margin keep focus rings from being clipped. */
  .collapsible { width: calc(50% + 2px); margin: 0 -4px -4px 8px; padding: 0 4px 4px; max-height: 200px;
                 opacity: 1; overflow: hidden; transition: max-height .28s cubic-bezier(.4,0,.2,1), width .28s cubic-bezier(.4,0,.2,1),
                             margin .28s cubic-bezier(.4,0,.2,1), opacity .2s ease, visibility .28s; }
  .collapsible.off { width: 0; margin: 0; max-height: 0; opacity: 0; visibility: hidden; padding: 0; }
  .check { display: flex; align-items: center; gap: 10px; min-height: 44px; font-size: 13px; font-weight: 400;
           color: var(--ink); cursor: pointer; }
  .check input { appearance: auto; -webkit-appearance: auto; accent-color: var(--ink); width: 16px; height: 16px;
                 flex-shrink: 0; margin: 0; padding: 0; }

  /* The price cap, set as large as it matters. */
  .price { display: flex; align-items: center; border-bottom: 1px solid var(--line); margin-top: 6px;
           font-size: 72px; font-weight: 700; letter-spacing: -2px; line-height: 1.2; }
  .price:focus-within { outline: 2px solid var(--ink); outline-offset: 4px; border-radius: 4px; border-bottom-color: transparent; }
  .price input { flex: 1; width: 100%; height: auto; margin: 0; padding: 0; border: 0; border-radius: 0; outline: none;
                 background: none; font: inherit; letter-spacing: inherit; -moz-appearance: textfield; }
  .price input:focus-visible { outline: none; }
  .price input::-webkit-outer-spin-button, .price input::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
  .price.long { font-size: 52px; }
  .price.longer { font-size: 40px; }
  .unit { display: flex; align-items: center; gap: 12px; margin-top: 14px; color: var(--muted); font-size: 13px; }
  .unit select { width: 96px; height: 44px; margin: 0; font-weight: 700; }
  .barcode { display: flex; gap: 4px; height: 48px; margin-top: 18px; overflow: hidden; }
  .barcode i { flex: 1 1 0; background: var(--ink); transition: flex-grow .3s ease; }
  .foot { margin-top: auto; padding-top: 20px; }
  #formMsg { margin: 0 0 8px; padding: 11px 12px; border-radius: 10px; font-size: 12px; font-weight: 700;
             line-height: 1.45; background: var(--err-bg); color: var(--err); }
  .why { margin: 0 0 10px; font-size: 12px; color: var(--muted); text-align: center; }
  .cta { width: 100%; height: 54px; border: 0; border-radius: 999px; background: var(--mint); color: var(--ink);
         font-family: inherit; font-weight: 700; font-size: 15px; cursor: pointer; }
  .cta[disabled] { background: var(--off-bg); color: var(--off-ink); cursor: not-allowed; }
  .cta[aria-busy=true] { background: var(--mint); color: var(--ink); cursor: progress; }
  .fineprint { color: var(--muted); font-size: 12px; line-height: 1.45; margin: 12px 0 0; text-align: center; }
  .fineprint a { display: block; width: fit-content; margin: 0 auto; padding: 14px 12px; color: var(--mint-ink); font-weight: 700; }

  /* Confirmation: the same pass, filled in. */
  .summary { display: flex; flex-wrap: wrap; gap: 20px 48px; margin: 24px 0 0; padding-top: 28px;
             border-top: 1px solid var(--edge); }
  .summary dt { color: var(--muted); font-size: 12px; font-weight: 700; margin-bottom: 4px; }
  .summary dd { margin: 0; font-size: 18px; font-weight: 700; }
  .tick { width: 44px; height: 44px; margin-top: 16px; border-radius: 50%; background: var(--mint);
          font-size: 20px; font-weight: 700; display: flex; align-items: center; justify-content: center; }
  .said { color: var(--muted); line-height: 1.5; margin: 0; }
  .again { width: 100%; height: 50px; border: 1.5px solid var(--ink); border-radius: 999px; background: none;
           color: var(--ink); font-family: inherit; font-size: 14px; font-weight: 700; cursor: pointer; }

  .seen { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px 24px; margin: 40px 0 0;
          color: var(--muted); font-size: 13px; }

  /* Four trip fields stop fitting on one line before the stub does. */
  @media (max-width: 1099px) {
    .trip { flex-direction: column; }
    .dates { flex: none; }
    .collapsible { width: auto; margin: 8px -4px -4px; }
    .collapsible.off { width: auto; margin: 0; }
  }
  @media (max-width: 999px) {
    .pass, .head { grid-template-columns: minmax(0, 1fr) 260px; }
    .headmain { padding: 6px 24px; }
    .main { padding: 20px 24px 28px; }
    .stub { padding: 20px 22px 0; }
    .route { grid-template-columns: 1fr 48px 1fr; }
    .leg::before, .leg::after { display: none; }
    .code { font-size: 56px; letter-spacing: -2px; }
    .price { font-size: 56px; }
    .price.long { font-size: 40px; }
    .price.longer { font-size: 32px; }
  }
  @media (max-width: 699px) {
    body { padding: 20px 16px 40px; }
    h1 { font-size: 32px; letter-spacing: -1px; margin: 16px 0 24px; text-align: left; }
    .pass, .head { grid-template-columns: minmax(0, 1fr); }
    .headmain { padding: 6px 12px 6px 20px; }
    .kicker { font-size: 12px; letter-spacing: 1.5px; }
    .main { padding: 20px 20px 24px; }
    .route { grid-template-columns: 1fr 36px 1fr; }
    .end:last-child .ac-list { left: auto; right: 0; }
    .stub { border-left: 0; border-top: 2px dashed var(--dash); padding: 22px 20px 0; }
    .stub::before, .stub::after { top: -17px; bottom: auto; width: 32px; height: 32px; border-radius: 50%; }
    .stub::before { left: -17px; }
    .stub::after { left: auto; right: -17px; }
    .barcode { display: none; }
    .foot { padding-top: 16px; }
    .seen { flex-direction: column; align-items: center; margin-top: 24px; font-size: 12px; }
  }
  /* Two native date fields side by side cut off the date this narrow. */
  @media (max-width: 360px) {
    .headmain { gap: 10px; padding-top: 14px; padding-bottom: 10px; }  /* the toggle wraps here */
    .dates { grid-template-columns: minmax(0, 1fr); gap: 12px 0; }
    .hint, .hint.bad { grid-column: 1; margin-top: -6px; }
  }

  /* Each part rises 8px into place. The hidden state lives in the KEYFRAME, so
     without animation support nothing is left invisible; "backwards" leaves no
     transform behind to trap the airport list in a stacking context. */
  @keyframes rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
  h1, form > * { animation: rise .42s cubic-bezier(.2,.7,.3,1) backwards; }
  form > *:nth-child(1) { animation-delay: 60ms; }
  form > *:nth-child(2) { animation-delay: 120ms; }
  form > *:nth-child(3) { animation-delay: 180ms; }

  @media (prefers-reduced-motion: reduce) {
    h1, form > * { animation: none; }
    .thumb, .seg, .collapsible, .barcode i { transition: none; }
  }
</style>
</head>
<body>
<div class="col">
  <div class="mast">fare<span class="w">watch</span></div>
  <h1>Get told when your flight gets cheap.</h1>

  <form id="f" class="pass">
    <div class="head">
      <div class="headmain">
        <span class="kicker">Watch request</span>
        <div class="segs" id="segs" role="group" aria-label="Trip type">
          <span class="thumb" aria-hidden="true"></span>
          <button type="button" class="seg on" id="segReturn" aria-pressed="true">Return</button>
          <button type="button" class="seg" id="segOneWay" aria-pressed="false">One way</button>
        </div>
      </div>
    </div>

    <div class="main">
      <div class="route">
        <div class="end">
          <label for="from">From</label>
          <div class="code empty" id="fromCode" aria-hidden="true"></div>
          <div class="ac"><input type="text" id="from" autocomplete="off" placeholder="City or airport"></div>
        </div>
        <div class="leg" aria-hidden="true">&#9992;&#65038;</div>
        <div class="end">
          <label for="to">To</label>
          <div class="code empty" id="toCode" aria-hidden="true"></div>
          <div class="ac"><input type="text" id="to" autocomplete="off" placeholder="City or airport"></div>
        </div>
      </div>

      <div class="trip">
        <div class="dates">
          <div><label for="d1">Depart from</label><input type="date" id="d1" value="2027-03-01"></div>
          <div><label for="d2">…up to</label><input type="date" id="d2" value="2027-08-31" aria-describedby="windowHint"></div>
          <div class="hint" id="windowHint" aria-live="polite"></div>
        </div>
        <div class="row collapsible" id="lengthRow">
          <div><label for="len">Nights</label><input type="number" id="len" value="14" min="1" inputmode="numeric" pattern="[0-9]*" aria-label="Trip length (nights)"></div>
          <div><label for="flex">Give or take</label><select id="flex"><option value="0" selected>Exact dates</option><option value="1">± 1 night</option><option value="2">± 2 nights</option><option value="3">± 3 nights</option></select></div>
        </div>
      </div>

      <div><label for="email">Email</label><input type="email" id="email" placeholder="you@example.com"></div>
      <label class="check"><input type="checkbox" id="everySearch"> Tell me after every check, not just the cheap ones</label>
    </div>

    <div class="stub">
      <label for="cap">Tell me under</label>
      <div class="price" id="priceBox"><span id="sym" aria-hidden="true">$</span><input type="number" id="cap" value="900"></div>
      <div class="unit"><select id="currency" aria-label="Currency">${CURRENCY_OPTIONS}</select><span>per person</span></div>
      <div class="barcode" aria-hidden="true">${BARCODE}</div>
      <div class="foot">
        <p id="formMsg" role="alert" hidden></p>
        <p class="why" id="why">Pick both airports to continue.</p>
        <button class="cta" id="cta" type="submit">Request this watch</button>
        ${FINEPRINT}
      </div>
    </div>
  </form>

  <!-- Takes the form's place on success. A reset form looks exactly like one
       that never sent, which is the whole reason this exists. -->
  <div class="pass" id="confirm" hidden>
    <div class="head"><div class="headmain"><span class="kicker">Watch request</span></div></div>
    <div class="main">
      <div class="route" aria-hidden="true">
        <div class="end"><span class="lab">From</span><div class="code" id="doneFrom"></div><div class="city" id="doneFromCity"></div></div>
        <div class="leg">&#9992;&#65038;</div>
        <div class="end"><span class="lab">To</span><div class="code" id="doneTo"></div><div class="city" id="doneToCity"></div></div>
      </div>
      <dl class="summary" id="confirmSummary"></dl>
    </div>
    <div class="stub">
      <div class="tick" aria-hidden="true">&#10003;</div>
      <h2>Request received</h2>
      <p class="said">You'll get an email once this search is approved.</p>
      <div class="barcode" aria-hidden="true">${BARCODE}</div>
      <div class="foot">
        <button type="button" class="again" id="again">Request another search</button>
        ${FINEPRINT}
      </div>
    </div>
  </div>

  ${renderSeen(tickerDeals)}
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

const SYMBOLS = ${SYMBOLS};
let sending = false;

function showFormMessage(text) {
  const el = document.getElementById("formMsg");
  el.textContent = text;
  el.hidden = false;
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
  for (const [side, code, city] of [["From", state.origin, state.originCity], ["To", state.destination, state.destinationCity]]) {
    document.getElementById("done" + side).textContent = code;
    document.getElementById("done" + side + "City").textContent = city;
  }
  for (const [name, value] of summaryRows(state)) {
    const dt = document.createElement("dt");
    dt.textContent = name;
    const dd = document.createElement("dd");
    dd.textContent = value;
    const pair = document.createElement("div");
    // The route is already drawn large above; kept for screen readers.
    if (name === "Route") pair.className = "sr";
    pair.append(dt, dd);
    dl.append(pair);
  }
  document.getElementById("f").hidden = true;
  document.getElementById("confirm").hidden = false;
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// Back to a blank form rather than the one they just sent: a second search is
// a new search, and leaving the old values in invites an accidental duplicate.
document.getElementById("again").addEventListener("click", () => {
  document.getElementById("f").reset();
  // reset() empties the inputs but not the codes picked into them.
  for (const id of ["from", "to"]) {
    const input = document.getElementById(id);
    delete input.dataset.code;
    delete input.dataset.city;
  }
  document.getElementById("formMsg").hidden = true;
  document.getElementById("confirm").hidden = true;
  document.getElementById("f").hidden = false;
  // It also restores the over-long default end date, so clamp it again.
  clampWindow();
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

  sending = true;
  cta.disabled = true;
  cta.setAttribute("aria-busy", "true");
  cta.textContent = "Sending…";
  document.getElementById("formMsg").hidden = true;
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
    if (!res.ok) { showFormMessage(data.error || "Something went wrong. Please try again."); return; }
    showConfirmation({
      origin: code("from"), destination: code("to"),
      departStart: val("d1"), departEnd: val("d2"),
      originCity: document.getElementById("from").dataset.city,
      destinationCity: document.getElementById("to").dataset.city,
      tripType, len, flex, cap: Number(val("cap")), currency: val("currency"),
    });
  } catch {
    showFormMessage("Could not reach the server. Please try again.");
  } finally {
    sending = false;
    cta.removeAttribute("aria-busy");
    cta.textContent = "Request this watch";
    update();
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
    input.value = a.city || a.name;   // the code is shown large above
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
  for (const input of [from, to]) paintCode(input);
  paintPrice();
  paintBarcode();

  const hint = document.getElementById("windowHint");
  hint.className = "hint" + (tooWide || badOrder ? " bad" : "");
  hint.textContent = !d1 || !d2 ? "" :
    badOrder ? "The second date must come after the first." :
    span + " days" + (tooWide ? ". The most we can watch in one go is " + MAX_WINDOW_DAYS + "." : "");
  document.getElementById("d2").setAttribute("aria-invalid", String(Boolean(d1 && d2) && (tooWide || badOrder)));

  // The summary panel was removed at Ryan's request, so update() now only
  // validates. The date hint above carries the one message clamping cannot
  // prevent: an end date before the start.
  const over = tooWide || badOrder;

  const unpicked = !from.dataset.code || !to.dataset.code;
  document.getElementById("why").hidden = !unpicked;
  document.getElementById("cta").disabled = sending || over || unpicked;
}

// Bar widths hashed from the trip (FNV-1a, then stirred once per bar): the same
// trip always prints the same code.
function barcodeWidths(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  const widths = [];
  for (let i = 0; i < 26; i++) {
    h = Math.imul(h ^ (h >>> 15), 2246822519);
    widths.push(1 + ((h >>> 13) & 3));
  }
  return widths;
}

// Never the email: nothing personal goes into a picture of the trip.
function paintBarcode() {
  const val = (id) => document.getElementById(id).value;
  const code = (id) => document.getElementById(id).dataset.code || "";
  const widths = barcodeWidths([code("from"), code("to"), tripType, val("d1"), val("d2"),
    val("len"), val("flex"), val("cap"), val("currency")].join(" "));
  for (const box of document.querySelectorAll(".barcode")) {
    widths.forEach((w, i) => { box.children[i].style.flexGrow = w; });
  }
}

// Three blanks until an airport is picked, and again while retyping.
function paintCode(input) {
  const box = document.getElementById(input.id + "Code");
  const code = input.dataset.code || "";
  box.className = "code" + (code ? "" : " empty");
  if (code) box.textContent = code;
  else box.innerHTML = "<i></i><i></i><i></i>";
}

// The symbol follows the currency, and long amounts step down to stay on the stub.
function paintPrice() {
  const symbol = SYMBOLS[document.getElementById("currency").value] || "";
  document.getElementById("sym").textContent = symbol;
  const length = (symbol + document.getElementById("cap").value).length;
  document.getElementById("priceBox").className = "price" + (length > 7 ? " longer" : length > 5 ? " long" : "");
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
  document.getElementById("segReturn").setAttribute("aria-pressed", String(!oneWay));
  document.getElementById("segOneWay").setAttribute("aria-pressed", String(oneWay));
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

for (const id of ["d1", "d2", "len", "flex", "cap", "currency"]) document.getElementById(id).addEventListener("input", update);
for (const id of ["from", "to"]) {
  document.getElementById(id + "Code").addEventListener("click", () => document.getElementById(id).focus());
}
update();
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
</script>
</body>
</html>`;
}
