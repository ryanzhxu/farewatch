import { MAX_PRIORITY_WEIGHT } from "../lib/watches";
import { CALLS_PER_ACCOUNT_PER_DAY, SERPAPI_ACCOUNT_COUNT } from "../config";

export function renderAdminPage(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/icon-180.png">
<meta name="theme-color" content="#10233F">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Admin">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<title>Farewatch Admin</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='18' fill='%2310233F'/%3E%3Ctext x='32' y='43' font-family='DM Sans,Helvetica,Arial,sans-serif' font-size='30' font-weight='700' fill='%230FBF8F' text-anchor='middle'%3Efw%3C/text%3E%3C/svg%3E">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;700&display=swap" rel="stylesheet">
<style>
  /* Soft consumer theme, approved 2026-12-05. Unlike the alert email, a web
     page can load DM Sans properly, so this is the reference rendering. */
  :root {
    --bg: #EEF3F0; --surface: #FFFFFF; --ink: #10233F; --muted: #6B7C93;
    --rule: #DDE6E0; --accent: #0FBF8F;
    /* Navy ON mint: white is 2.37:1 and fails AA, navy is 6.65:1. */
    --accent-ink: #10233F;
    --tint: #DFF3EC; --tint-ink: #0A7D5C;
    /* Mint dark enough for TEXT: the accent is 2.37:1 on white and fails AA. */
    --mint-ink: #097050;
    /* Amber for a staged, unsaved change. Matches the public pages rather
       than inventing a second warning colour. */
    --warn: #B4531F; --warn-bg: #FCEFE4;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 30px 18px 48px; background: var(--bg); color: var(--ink);
    font-family: "DM Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    font-size: 14px;
  }
  .wrap { max-width: 1200px; margin: 0 auto;
          padding-left: env(safe-area-inset-left); padding-right: env(safe-area-inset-right); }

  header { display: flex; align-items: center; gap: 9px; margin-bottom: 14px; }
  .dot { width: 12px; height: 12px; border-radius: 6px; background: var(--accent); flex: none; }
  .brand { font-weight: 700; font-size: 14px; letter-spacing: -.2px; }
  .brand .w { color: var(--mint-ink); }
  .sub { color: var(--muted); font-size: 11px; }
  .spacer { flex: 1; }

  .budget { color: var(--muted); font-size: 12px; margin-bottom: 18px; }

  button {
    font-family: inherit; font-size: 12px; border-radius: 999px; cursor: pointer;
    border: 1px solid var(--rule); background: transparent; color: var(--ink);
    padding: 6px 11px; transition: background .12s ease, border-color .12s ease;
  }
  button:hover { background: var(--tint); border-color: var(--accent); }
  button.primary { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); font-weight: 700; padding: 8px 14px; }
  button.primary:hover { filter: brightness(.95); }
  button.danger:hover { background: #FDECEC; border-color: #E8112D; color: #B00C22; }
  button[disabled] { opacity: .45; cursor: not-allowed; filter: none; }
  button[disabled]:hover { background: transparent; border-color: var(--rule); }
  button.primary[disabled]:hover { background: var(--accent); border-color: var(--accent); }

  /* A destructive click arms in place rather than popping a browser confirm()
     dialog, which looks nothing like the rest of the app. Reverts on its own
     if the second click never comes, so an armed button cannot linger
     indefinitely as a trap for the next careless click nearby. */
  .confirm-inline { display: inline-flex; align-items: center; gap: 6px; }
  .confirm-inline .confirm-yes { background: var(--warn-bg); border-color: var(--warn); color: var(--warn); font-weight: 700; }
  .confirm-inline .confirm-yes:hover { filter: brightness(.97); }
  .confirm-inline .confirm-no { border-color: transparent; background: none; color: var(--muted); }
  .confirm-inline .confirm-no:hover { background: none; border-color: transparent; text-decoration: underline; }

  /* Compact card: route and cap share the top line, so the cap costs no
     dedicated column -- four lines per card, nothing decorative. */
  .cards { display: grid; grid-template-columns: repeat(2, 1fr); gap: 14px; }
  @media (max-width: 860px) { .cards { grid-template-columns: 1fr; } }
  .card {
    background: var(--surface); border: 1px solid var(--rule); border-radius: 16px;
    padding: 14px 16px; cursor: pointer;
    transition: border-color .14s ease, box-shadow .14s ease, transform .14s ease;
  }
  .card:hover { border-color: var(--accent); box-shadow: 0 6px 18px rgba(16,35,63,.09); transform: translateY(-2px); }
  .card:active { transform: translateY(0); box-shadow: none; }
  .card:focus-visible { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--tint); }
  /* The whole card opens the editor, so anything else clickable inside it must
     stop the click from bubbling -- see stopPropagation in the handlers. */
  .card .bottom button { cursor: pointer; }

  /* Design S-A: its own rail between the dates and the buttons. The card
     grows by about 40px and nothing else moves. */
  .budget { margin-top: 12px; padding-top: 10px; border-top: 1px solid var(--rule); }
  .budget-top { display: flex; align-items: baseline; gap: 8px; }
  .budget-label { font-size: 9px; font-weight: 700; letter-spacing: 1.2px; color: var(--mint-ink); }
  .budget-value { margin-left: auto; font-size: 13px; font-weight: 700; color: var(--mint-ink); }
  .budget-note { font-size: 10.5px; color: var(--muted); margin-top: 2px;
                 display: flex; align-items: center; gap: 8px; }
  .budget-note > span { flex: 1; min-width: 0; }
  .capbox { display: inline-flex; align-items: center; gap: 5px; margin: 0;
            font-size: 9px; font-weight: 700; letter-spacing: .6px; color: var(--muted); }
  .capbox input { width: 58px; margin: 0; padding: 4px 6px; font-size: 11px;
                  text-align: center; border-radius: 8px; }
  .capbox input.pending { border-color: var(--warn); color: var(--warn); font-weight: 700; }
  .budget-value.pending { color: var(--muted); font-weight: 400; }
  input.weight { -webkit-appearance: none; appearance: none; width: 100%;
                 height: 6px; border-radius: 3px; background: var(--rule);
                 margin: 10px 0 4px; cursor: pointer; }
  input.weight::-webkit-slider-thumb { -webkit-appearance: none; appearance: none;
                 width: 18px; height: 18px; border-radius: 999px;
                 background: var(--ink); cursor: pointer; }
  input.weight::-moz-range-thumb { width: 18px; height: 18px; border: 0;
                 border-radius: 999px; background: var(--ink); cursor: pointer; }

  .daybar { margin: 0 0 14px; }
  .daybar-top { display: flex; align-items: baseline; margin-bottom: 6px; }
  .daybar-label { font-size: 9px; font-weight: 700; letter-spacing: 1.2px; color: var(--mint-ink); }
  .daybar-count { margin-left: auto; font-size: 11px; color: var(--muted); }
  .daybar-track { height: 10px; border-radius: 5px; background: var(--rule); overflow: hidden; }
  .daybar-fill { height: 10px; border-radius: 5px; background: var(--accent); width: 0; }

  /* Sticky, because the cards scroll and unsaved state must not scroll away. */
  .savebar { position: sticky; bottom: 14px; z-index: 15; display: flex; align-items: center;
             gap: 8px; margin-top: 16px; padding: 12px 14px; border-radius: 14px;
             background: var(--ink); color: #fff; font-size: 13px; font-weight: 700;
             box-shadow: 0 10px 28px rgba(16,35,63,.22); }
  .savebar .spacer { flex: 1; }
  .savebar button { color: #fff; border-color: rgba(255,255,255,.35); background: transparent; }
  .savebar button:hover { background: rgba(255,255,255,.12); border-color: #fff; }
  .savebar button.primary { color: var(--accent-ink); background: var(--accent); border-color: var(--accent); }

  /* A pending slider is amber: it is a promise, not a fact.
     The whole thumb has to be restated, not just its colour -- WebKit treats
     a second ::-webkit-slider-thumb rule as a fresh box and drops the size
     set by the first, which made the thumb disappear entirely. */
  input.weight.pending::-webkit-slider-thumb { -webkit-appearance: none; appearance: none;
                 width: 18px; height: 18px; border-radius: 999px;
                 background: var(--warn); cursor: pointer; }
  input.weight.pending::-moz-range-thumb { width: 18px; height: 18px; border: 0;
                 border-radius: 999px; background: var(--warn); cursor: pointer; }
  .budget-value.staged { color: var(--warn); }

  #confirmOverlay { display: none; position: fixed; inset: 0; background: rgba(16,35,63,.35);
                    align-items: center; justify-content: center; padding: 18px; z-index: 30; }
  #confirmOverlay.open { display: flex; }
  #confirmSheet { background: var(--surface); border-radius: 18px; max-width: 460px; width: 100%;
                  max-height: 86vh; overflow-y: auto;
                  padding: 22px calc(22px + env(safe-area-inset-right)) 22px calc(22px + env(safe-area-inset-left)); }
  #confirmSheet h3 { margin: 0 0 8px; font-size: 18px; letter-spacing: -.3px; }
  #confirmSheet .said { margin: 0 0 16px; font-size: 12px; line-height: 1.5; color: var(--muted); }
  .chg { display: flex; align-items: baseline; gap: 10px; padding: 9px 0; border-bottom: 1px solid var(--rule); font-size: 13px; }
  .chg .who2 { flex: 1; min-width: 0; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chg .was { color: var(--muted); }
  .chg .now { font-weight: 700; }
  .chg .now.up { color: var(--mint-ink); }
  .chg .now.down { color: var(--warn); }
  .confirm-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 16px; }
  .who { font-size: 17px; font-weight: 700; letter-spacing: -.2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  /* The reference is the quietest thing on the card: bottom, right, faint,
     monospaced, below a hairline. Present when wanted, never read first. */
  .refbar { display: flex; margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--rule); }
  .ref { margin-left: auto; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
         font-size: 10px; letter-spacing: .3px; color: #9AA8B8; }
  .card .top { display: flex; align-items: center; gap: 8px; }
  .route { font-size: 20px; font-weight: 700; letter-spacing: -.3px; }
  .arrow { color: var(--muted); font-size: 13px; }
  .cap { font-size: 17px; font-weight: 700; letter-spacing: -.2px; }
  .line { color: var(--muted); font-size: 12px; margin-top: 6px; }
  .bottom { display: flex; align-items: center; gap: 7px; margin-top: 10px; flex-wrap: wrap; }
  .chip { display: inline-flex; align-items: center; gap: 5px; border-radius: 999px; font-size: 10px; font-weight: 700; padding: 3px 9px; }
  .chip.on { background: var(--accent); color: var(--accent-ink); }
  .chip.off { background: transparent; border: 1px solid var(--rule); color: var(--muted); font-weight: 400; }

  details.budget-detail { margin-top: 26px; }
  details.budget-detail summary { cursor: pointer; color: var(--muted); font-size: 12px; }
  table { width: 100%; border-collapse: collapse; margin-top: 12px; background: var(--surface); border-radius: 14px; overflow: hidden; }
  th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--rule); font-size: 12px; }
  th { color: var(--muted); font-weight: 700; font-size: 10px; letter-spacing: 1px; text-transform: uppercase; }
  tr:last-child td { border-bottom: 0; }

  /* Form: a centred dialog on desktop, a bottom sheet on a phone. */
  #overlay { display: none; position: fixed; inset: 0; background: rgba(16,35,63,.35); align-items: center; justify-content: center; padding: 18px; z-index: 20; }
  /* The side padding adds the safe-area inset because the page asks for
     viewport-fit=cover, which lets an installed app run under the rounded
     corners. Without it the inputs sit flush against the glass on a phone --
     invisible in a desktop emulator, obvious in the hand. */
  #sheet { background: var(--surface); border-radius: 28px; max-height: 90vh;
           width: 520px; max-width: 100%; overflow-y: auto;
           padding: 22px calc(22px + env(safe-area-inset-right)) 22px calc(22px + env(safe-area-inset-left)); }
  @media (max-width: 560px) {
    #overlay { align-items: flex-end; padding: 0; }
    #sheet { border-radius: 28px 28px 0 0; max-height: 92vh; width: 100%; }
    /* Paired fields stack, as the public form's have always done. Side by
       side, a date input and its calendar button get about 160px on a phone
       and the placeholder alone fills it. */
    .row { flex-direction: column; gap: 12px; }
  }
  #sheet h3 { margin: 0 0 16px; font-size: 19px; letter-spacing: -.3px; }
  label { display: block; margin-top: 12px; font-size: 12px; font-weight: 700; }
  label.inline { display: inline-flex; align-items: center; gap: 6px; font-weight: 400; margin-top: 8px; color: var(--muted); }
  input[type=text], input[type=date], input[type=number], input[type=email], select {
    font-family: inherit; font-size: 14px; width: 100%; margin-top: 5px;
    padding: 10px 12px; border: 1px solid var(--rule); border-radius: 12px;
    background: var(--surface); color: var(--ink);
  }
  input:focus, select:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--tint); }
  .row { display: flex; gap: 10px; }
  .row > * { flex: 1; min-width: 0; }

  /* Airport picker. Native datalist cannot show "Vancouver · YVR" while
     submitting "YVR", so this is a small custom listbox. */
  .ac { position: relative; }
  .ac-list { position: absolute; left: 0; right: 0; top: 100%; z-index: 5; background: var(--surface); border: 1px solid var(--rule); border-radius: 12px; margin-top: 4px; max-height: 240px; overflow-y: auto; display: none; box-shadow: 0 8px 24px rgba(16,35,63,.10); }
  .ac-list.open { display: block; }
  .ac-item { padding: 9px 12px; cursor: pointer; font-size: 13px; }
  .ac-item:hover, .ac-item.active { background: var(--tint); }

  /* Review queue. Hidden entirely when nothing is pending -- an empty table
     with headings reads as a broken feature rather than an idle one. */
  .queue { margin: 26px 0 8px; }
  .queue h2 { font-size: 12px; letter-spacing: 1.4px; text-transform: uppercase; color: var(--muted); margin: 0 0 10px; }
  .cap { background: #fff; border: 1px solid var(--rule); border-radius: 12px; padding: 14px 16px; margin-bottom: 14px; }
  .cap-head { display: flex; justify-content: space-between; font-size: 12px; letter-spacing: 1px; text-transform: uppercase; color: var(--muted); }
  .cap-head strong { color: var(--ink); letter-spacing: 0; text-transform: none; font-size: 14px; }
  .cap-bar { height: 8px; border-radius: 999px; background: var(--rule); margin: 10px 0 8px; overflow: hidden; }
  .cap-fill { height: 100%; background: var(--accent); }
  .cap-note { font-size: 12px; color: var(--muted); }
  .cap-note.over { color: #9A5B00; font-weight: 600; }
  table.q { width: 100%; border-collapse: collapse; font-size: 13px; }
  table.q th { text-align: left; font-size: 10px; letter-spacing: 1.2px; text-transform: uppercase; color: var(--muted); padding: 0 10px 8px 0; font-weight: 600; }
  table.q td { padding: 12px 10px 12px 0; border-top: 1px solid var(--rule); vertical-align: middle; }
  table.q .who b { display: block; }
  table.q .who span { color: var(--muted); font-size: 11px; }
  table.q .route { font-weight: 700; }
  table.q .dim { color: var(--muted); }
  table.q .cost.heavy { font-weight: 700; color: #9A5B00; }
  table.q .no-room { font-size: 10px; font-weight: 700; color: #B00C22; }
  .ac-item .code { font-weight: 700; margin-right: 7px; }
  .ac-item .where { color: var(--muted); font-size: 12px; }
  .ac-empty { padding: 10px 12px; color: var(--muted); font-size: 12px; }

  .cityRow { display: flex; gap: 8px; align-items: center; margin-top: 8px; }
  .cityRow .ac { flex: 1; }
  /* After the two rules above, not before: same specificity, so an override
     placed earlier in the sheet loses and the picker stayed squeezed into a
     third of the row next to "nearby" and "remove". */
  @media (max-width: 560px) {
    .cityRow { flex-wrap: wrap; }
    .cityRow .ac { flex: 1 1 100%; }
  }
  .hint { color: var(--muted); font-size: 11px; margin-top: 5px; }
  .actions-row { display: flex; gap: 10px; margin-top: 20px; }
  .actions-row button { flex: 1; padding: 11px; font-size: 13px; }

  .toast {
    position: fixed; left: 50%; bottom: 28px; transform: translate(-50%, 12px);
    background: var(--ink); color: #fff; padding: 11px 18px; border-radius: 10px;
    font-size: 13px; font-weight: 500; opacity: 0; pointer-events: none;
    transition: opacity .15s ease, transform .15s ease; z-index: 60; max-width: 90vw;
  }
  .toast.show { opacity: 1; transform: translate(-50%, 0); }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div class="brand">fare<span class="w">watch</span></div>
    <div class="sub">admin</div>
    <div class="spacer"></div>
    <button class="primary" onclick="openForm()">+ New watch</button>
  </header>
  <div class="budget" id="budgetLine">&nbsp;</div>

  <section class="queue" id="queue" style="display:none;">
    <h2>Pending requests</h2>
    <div class="cap">
      <div class="cap-head"><span>Committed capacity</span><strong id="capText">&nbsp;</strong></div>
      <div class="cap-bar"><div class="cap-fill" id="capFill" style="width:0%"></div></div>
      <div class="cap-note" id="capNote">&nbsp;</div>
    </div>
    <table class="q">
      <thead><tr><th>Person</th><th>Route</th><th>Departure window</th><th>Cost per sweep</th><th></th></tr></thead>
      <tbody id="queueRows"></tbody>
    </table>
  </section>

  <div class="daybar">
    <div class="daybar-top">
      <span class="daybar-label">TODAY'S SEARCHES</span>
      <span class="daybar-count" id="dayCount"></span>
    </div>
    <div class="daybar-track"><div class="daybar-fill" id="dayFill"></div></div>
  </div>

  <!-- Overrides every watch's own reportEverySearch, present and future:
       "on" means every search run anywhere emails the owner, deal or not. -->
  <label class="inline" style="margin:4px 0 16px;">
    <input type="checkbox" id="watchAllFlights" onchange="toggleWatchAllFlights(this.checked)">
    Watch all flights — email me after every search, for every watch, regardless of its own report setting
  </label>
  <div class="cards" id="cards"></div>

  <!-- Design V-A. Appears only while something is pending; nothing a slider
       does is written until Save is confirmed. -->
  <div class="savebar" id="savebar" hidden>
    <span id="savebarCount"></span>
    <span class="spacer"></span>
    <button onclick="discardWeights()">Discard</button>
    <button class="primary" onclick="openConfirm()">Save</button>
  </div>

  <div id="confirmOverlay">
    <div id="confirmSheet">
      <h3>Apply these changes?</h3>
      <p class="said">Nothing has been saved yet. The day's searches are split between
        every active watch, so one change moves the others.</p>
      <div id="confirmList"></div>
      <div class="confirm-actions">
        <button onclick="closeConfirm()">Cancel</button>
        <button class="primary" id="applyBtn" onclick="applyWeights()">Apply changes</button>
      </div>
    </div>
  </div>

  <details class="budget-detail">
    <summary>Budget split across active watches</summary>
    <table id="budgetTable">
      <thead><tr><th>Watch</th><th>Weight</th><th>Calls/day</th><th>Est. days to first sweep</th></tr></thead>
      <tbody id="budgetRows"></tbody>
    </table>
  </details>
</div>

<div id="overlay">
  <div id="sheet">
    <h3 id="formTitle">New watch</h3>
    <form id="watchForm">
      <input type="hidden" id="watchId">

      <label>Flying from</label>
      <div class="ac"><input type="text" id="origin" autocomplete="off" placeholder="Search a city or airport" required></div>

      <label>Flying to</label>
      <div>
        <label class="inline"><input type="radio" name="destType" value="cities" checked onchange="toggleDestType()"> Specific cities</label>
        <label class="inline" style="margin-left:14px;"><input type="radio" name="destType" value="country" onchange="toggleDestType()"> A whole country</label>
      </div>
      <div id="citiesSection">
        <div id="cityRows"></div>
        <button type="button" onclick="addCityRow()" style="margin-top:9px;">+ add city</button>
      </div>
      <div id="countrySection" style="display:none;">
        <input type="text" id="country" placeholder="e.g. Japan">
      </div>

      <div class="row">
        <div><label>Depart from<input type="date" id="departStart" required></label></div>
        <div><label>Depart up to<input type="date" id="departEnd" required></label></div>
      </div>
      <div class="row">
        <div><label>Return from<input type="date" id="returnStart" required></label></div>
        <div><label>Return up to<input type="date" id="returnEnd" required></label></div>
      </div>

      <div class="row">
        <div><label>Tell me under (CAD)<input type="number" id="maxPriceCad" required></label></div>
        <div><label>Priority weight<input type="number" id="priorityWeight" value="1" min="1"></label></div>
      </div>

      <label>Alert recipient email<input type="email" id="recipientEmail" placeholder="blank = you"></label>
      <label class="inline"><input type="checkbox" id="reportEverySearch"> Report every search to my inbox, even non-deals</label>
      <label class="inline"><input type="checkbox" id="alwaysLink"> Include the flight link even when it is not a deal</label>

      <details style="margin-top:14px;">
        <summary style="cursor:pointer; color:var(--muted); font-size:11px; letter-spacing:1px; text-transform:uppercase;">Advanced (weekend-trip rules)</summary>
        <label class="inline"><input type="checkbox" id="requireSaturdayArrival"> Must land Saturday (no Friday hotel)</label>
        <label>Also alert if X% below rolling median<input type="number" id="medianThresholdPct" step="0.01" min="0" max="1" placeholder="blank = off"></label>
        <label>Pool type<select id="poolType">
          <option value="">(none — simple watch)</option>
          <option value="priority">priority (checked every tick)</option>
          <option value="regular">regular (cursor-rotated)</option>
        </select></label>
      </details>

      <div class="actions-row">
        <button type="button" onclick="closeForm()">Cancel</button>
        <button type="submit" class="primary">Save watch</button>
      </div>
    </form>
  </div>
</div>

<div id="toast" class="toast" role="status" aria-live="polite"></div>

<script>
let watches = [];
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

/* ---------------------------------------------------- airport autocomplete */
function attachPicker(input) {
  const box = input.closest(".ac");
  const list = document.createElement("div");
  list.className = "ac-list";
  box.appendChild(list);
  let items = [], active = -1, timer;

  const close = () => { list.classList.remove("open"); active = -1; };
  const choose = (a) => {
    input.value = a.city ? a.city + " · " + a.iata : a.iata;
    input.dataset.code = a.iata;
    close();
  };
  const paint = () => {
    list.innerHTML = items.length
      ? items.map((a, i) =>
          '<div class="ac-item' + (i === active ? " active" : "") + '" data-i="' + i + '">' +
          '<span class="code">' + esc(a.iata) + '</span>' + esc(a.city || a.name) +
          '<div class="where">' + esc(a.name) + '</div></div>').join("")
      : '<div class="ac-empty">No airport matches that.</div>';
    list.classList.add("open");
  };

  input.addEventListener("input", () => {
    delete input.dataset.code;           // typing invalidates any prior pick
    const q = input.value.trim();
    clearTimeout(timer);
    if (q.length < 2) return close();
    // Debounced so a fast typist does not fire a request per keystroke. The
    // endpoint reads a bundled dataset, so this costs no API quota either way.
    timer = setTimeout(async () => {
      const res = await fetch("/admin/api/airports?q=" + encodeURIComponent(q));
      items = (await res.json()).airports || [];
      active = -1;
      paint();
    }, 140);
  });
  input.addEventListener("keydown", (e) => {
    if (!list.classList.contains("open")) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      active = Math.max(0, Math.min(items.length - 1, active + (e.key === "ArrowDown" ? 1 : -1)));
      paint();
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault(); choose(items[active]);
    } else if (e.key === "Escape") close();
  });
  list.addEventListener("mousedown", (e) => {
    const el = e.target.closest(".ac-item");
    if (el) { e.preventDefault(); choose(items[Number(el.dataset.i)]); }
  });
  input.addEventListener("blur", () => setTimeout(close, 120));
}

// A picked airport carries its code in dataset. A bare 3-letter code typed by
// hand is still honoured, so the admin's old muscle memory keeps working.
function codeOf(input) {
  if (input.dataset.code) return input.dataset.code;
  const raw = input.value.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(raw) ? raw : "";
}
function setAirport(input, code) {
  input.value = code || "";
  if (code) input.dataset.code = code; else delete input.dataset.code;
}

let budgetById = {};
const MAX_WEIGHT = ${MAX_PRIORITY_WEIGHT};
const MAX_CEILING = ${CALLS_PER_ACCOUNT_PER_DAY * SERPAPI_ACCOUNT_COUNT};

// Registered only so the page is installable and a push subscription has
// something to attach to later. The worker itself caches nothing.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

/* ------------------------------------------------------------------ render */
async function loadWatches() {
  const res = await fetch("/admin/api/watches");
  const data = await res.json();
  watches = data.watches;
  const sorted = [...data.watches].sort((a, b) => Number(b.active) - Number(a.active));
  budgetById = Object.fromEntries(data.budgetSplit.map((b) => [b.id, b]));
  renderCards(sorted);
  renderBudget(data.budgetSplit);
  renderDayBar(data.budgetSplit);
  const active = data.watches.filter((w) => w.active).length;
  // Read off the split rather than typed in: the hardcoded "21" here outlived
  // the move to six SerpApi accounts and was wrong by half.
  const perDay = data.budgetSplit.reduce((sum, b) => sum + b.callsPerDay, 0);
  document.getElementById("budgetLine").textContent =
    data.watches.length + " watches · " + active + " active · " + perDay + " searches/day shared";
}

async function loadRequests() {
  const res = await fetch("/admin/api/requests");
  const { requests, capacity } = await res.json();
  const section = document.getElementById("queue");

  // An empty table with headings reads as a broken feature rather than an
  // idle one, so the whole section disappears when nothing is pending.
  if (!requests.length) { section.style.display = "none"; return; }
  section.style.display = "";

  const perDay = capacity.perDay;
  document.getElementById("capText").textContent =
    capacity.committed + " of " + perDay + " searches/day";
  document.getElementById("capFill").style.width =
    Math.min(100, Math.round((capacity.committed / perDay) * 100)) + "%";

  // The number that actually decides the review: whether saying yes to
  // everything would exceed what a day can pay for.
  const over = capacity.committed + capacity.pendingTotal > perDay;
  const note = document.getElementById("capNote");
  note.className = "cap-note" + (over ? " over" : "");
  note.textContent = over
    ? "Approving all " + requests.length + " pending would add " + capacity.pendingTotal +
      " calls/sweep \u2014 more than today's budget allows."
    : "Approving all " + requests.length + " pending would add " + capacity.pendingTotal + " calls/sweep.";

  document.getElementById("queueRows").innerHTML = requests.map((r) => {
    const heavy = r.callsPerSweep > capacity.perTick;
    // What this ONE request would push the committed total to -- not the
    // aggregate "approve everything" figure above, which says nothing about
    // whether THIS row, approved on its own right now, still fits.
    const noRoom = capacity.committed + r.callsPerSweep > perDay;
    const dest = r.destinations.length === 1 ? r.destinations[0] : r.destinations.length + " cities";
    // Single-quoted HTML attributes, double-quoted JS strings: nothing needs
    // escaping, so there is no escape to get wrong. The previous version nested
    // quotes inside an attribute inside a string inside a template literal and
    // produced a syntax error that killed the WHOLE inline script, taking the
    // watch cards down with it.
    return "<tr>" +
      "<td class='who'><b>" + esc(r.name) + "</b><span>" + esc(r.email) + "</span></td>" +
      "<td class='route'>" + esc(r.origin) + " \u2192 " + esc(dest) + "</td>" +
      "<td class='dim'>" + fmt(r.departStart) + " \u2013 " + fmt(r.departEnd) + "</td>" +
      "<td class='cost" + (heavy ? " heavy" : "") + "'>" + r.callsPerSweep + " calls/sweep" +
        (noRoom ? "<br><span class='no-room'>no room today</span>" : "") + "</td>" +
      "<td style='text-align:right; white-space:nowrap;'>" +
        "<button class='primary' data-req='" + esc(r.id) + "' data-act='approve'" +
          (noRoom ? " disabled title='Approving this would need more calls/day than the budget has left.'" : "") +
          ">Approve</button> " +
        "<button data-req='" + esc(r.id) + "' data-act='reject'>Reject</button>" +
      "</td></tr>";
  }).join("");
}

// Delegated rather than inline onclick, for the same reason.
document.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-req]");
  if (!btn) return;
  const id = btn.dataset.req, action = btn.dataset.act;
  // Approving starts spending SerpApi budget immediately, so it arms like a
  // destructive action; rejecting a request costs nothing and needs no
  // second click.
  if (action === "approve") arm(btn, "Really approve?", () => decide(id, action));
  else decide(id, action);
});

async function decide(id, action) {
  const res = await fetch("/admin/api/requests/" + id + "/" + action, { method: "POST" });
  if (!res.ok) { alert((await res.json()).error || "failed"); return; }
  await loadRequests();
  await loadWatches();
}

function destLabel(w) {
  if (w.destinationType === "country") return w.country;
  const codes = w.cities.map((c) => c.code);
  return codes.length <= 3 ? codes.join(", ") : codes.slice(0, 3).join(", ") + " +" + (codes.length - 3);
}
function destShort(w) {
  if (w.destinationType === "country") return w.country;
  return w.cities.length === 1 ? w.cities[0].code : w.cities.length + " cities";
}
const fmt = (iso) => new Date(iso + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });

function renderCards(rows) {
  // The recipient is the headline, not the route: these are distinguished by
  // WHO the search is for -- several can share a route, and the owner thinks
  // of them as "Rose's search", not "the YVR-YYZ one".
  document.getElementById("cards").innerHTML = rows.map((w) => \`
    <div class="card" tabindex="0" role="button" data-id="\${w.id}"
         onclick="openForm('\${w.id}')"
         onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();openForm('\${w.id}')}">
      <div class="top">
        <div style="min-width:0; flex:1;">
          <div class="who">\${esc(w.recipientEmail || "You")}</div>
        </div>
        <span class="cap">$\${w.maxPriceCad}</span>
      </div>
      <div class="line" style="margin-top:10px;">
        <strong style="color:var(--ink); font-size:13px;">\${esc(w.origin)} → \${esc(destShort(w))}</strong>
        · \${esc(destLabel(w))}
      </div>
      <div class="line">\${fmt(w.departStart)}–\${fmt(w.departEnd)} → \${fmt(w.returnStart)}–\${fmt(w.returnEnd)}</div>
      \${w.active ? budgetBlock(w.id) : ""}
      <div class="bottom">
        <span class="chip \${w.active ? "on" : "off"}">\${stateOf(w)}</span>
        <span class="spacer"></span>
        <button onclick="stop(event); pauseResume('\${w.id}', \${!w.active})">\${w.active ? "Pause" : "Resume"}</button>
        <button onclick="stop(event); runNow('\${w.id}')">Run now</button>
        <button class="danger" onclick="stop(event); arm(this, 'Really delete?', () => deleteWatchRow('\${w.id}'))">Delete</button>
      </div>
      \${w.clientRef && w.searchRef
        ? \`<div class="refbar"><span class="ref">C·\${esc(w.clientRef)} / S·\${esc(w.searchRef)}</span></div>\`
        : ""}
    </div>\`).join("");
}

// Buttons live inside a card that is itself a button. Without this, pausing a
// watch would also open its editor.
function stop(e) { e.stopPropagation(); }

// Replaces a destructive button with "Really <x>? / Cancel" in place, rather
// than a browser confirm() dialog that looks nothing like the rest of the
// app. Reverts on its own after a few seconds if the second click never
// comes, so an armed button cannot sit there as a trap for a later click.
const ARM_MS = 4000;
function arm(btn, confirmText, run) {
  const wrap = document.createElement("span");
  wrap.className = "confirm-inline";
  wrap.innerHTML =
    "<button type='button' class='confirm-yes'>" + confirmText + "</button>" +
    "<button type='button' class='confirm-no'>Cancel</button>";
  btn.replaceWith(wrap);

  const timer = setTimeout(revert, ARM_MS);
  function revert() { clearTimeout(timer); wrap.replaceWith(btn); }

  wrap.querySelector(".confirm-yes").addEventListener("click", (e) => { stop(e); clearTimeout(timer); run(); });
  wrap.querySelector(".confirm-no").addEventListener("click", (e) => { stop(e); revert(); });
}

// "Paused" and "Expired" are both inactive, and the difference matters: one
// was a decision, the other is just a date that went by. Derived rather than
// stored, so it stays right without anything having to run.
function stateOf(w) {
  if (w.active) return "Active";
  const today = new Date().toISOString().slice(0, 10);
  return w.departEnd < today ? "Expired" : "Paused";
}

// Design S-A: a labelled rail of its own between the dates and the buttons.
// Paused watches get none -- they are allocated nothing, and a slider that
// cannot move is worse than no slider.
function budgetBlock(id) {
  const b = budgetById[id];
  if (!b) return "";
  const refresh = refreshText(b.daysPerSweep);
  // A ceiling is a decision, not a squeeze, and the note has to say which.

  return \`
      <div class="budget" data-budget="\${id}">
        <div class="budget-top">
          <span class="budget-label">SEARCHES A DAY</span>
          <span class="budget-value">\${b.callsPerDay}/day</span>
        </div>
        <input type="range" min="1" max="\${MAX_WEIGHT}" value="\${b.weight}"
               data-id="\${id}" class="weight"
               onclick="stop(event)"
               oninput="stop(event); stageWeight('\${id}', this)"
               onchange="stop(event)">
        <div class="budget-note">
          <span>wants \${b.wantsPerDay}/day · \${refresh}</span>
          <label class="capbox" onclick="stop(event)">max/day
            <input type="number" class="cap" min="1" max="\${MAX_CEILING}" placeholder="no cap"
                   value="\${b.maxCallsPerDay == null ? "" : b.maxCallsPerDay}"
                   onclick="stop(event)" oninput="stop(event); stageCap('\${id}', this)"></label>
        </div>
      </div>\`;
}

function renderDayBar(rows) {
  const used = rows.reduce((sum, r) => sum + r.callsPerDay, 0);
  const total = ${CALLS_PER_ACCOUNT_PER_DAY * SERPAPI_ACCOUNT_COUNT};
  document.getElementById("dayCount").textContent = used + " of " + total + " allocated";
  document.getElementById("dayFill").style.width =
    Math.min(100, Math.round((used / total) * 100)) + "%";
}

// Staged, never written. A slider now only records an intention; the page
// keeps it in a pending map until Save is confirmed, so a stray touch on a
// phone cannot quietly change what a subscriber gets.
let pending = {};
let pendingCaps = {};

function stageWeight(id, input) {
  const weight = Number(input.value);
  if (weight === (budgetById[id] || {}).weight) delete pending[id];
  else pending[id] = weight;

  input.classList.toggle("pending", id in pending);
  renderSaveBar();
  schedulePreview();
}

/**
 * What the whole fleet would look like, asked for while the thumb is moving.
 *
 * The figures cannot be worked out here -- one slider moves every other
 * watch's share, and only the allocator knows by how much -- so the server is
 * asked. Debounced because a drag fires on every pixel, and sequenced because
 * a slow answer must not overwrite a newer one.
 */
let previewTimer = null;
let previewSeq = 0;

function schedulePreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(runPreview, 180);
}

async function runPreview() {
  const mine = ++previewSeq;
  if (!Object.keys(pending).length && !Object.keys(pendingCaps).length) {
    paintBudget(Object.values(budgetById), false);
    return;
  }
  const res = await fetch("/admin/api/watches/budget/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ weights: pending, caps: pendingCaps }),
  }).catch(() => null);
  if (!res || !res.ok || mine !== previewSeq) return;

  const { budgetSplit } = await res.json();
  paintBudget(budgetSplit, true);
}

/**
 * Writes the figures into the cards in place.
 *
 * Deliberately not a re-render: rebuilding the cards would replace the very
 * slider under the finger and the drag would stop dead.
 */
function paintBudget(rows, staged) {
  for (const r of rows) {
    const block = document.querySelector('[data-budget="' + r.id + '"]');
    if (!block) continue;
    const value = block.querySelector(".budget-value");
    value.textContent = r.callsPerDay + "/day";
    value.classList.toggle("staged", staged);
    const note = block.querySelector(".budget-note > span");
    if (note) note.textContent = "wants " + r.wantsPerDay + "/day · " + refreshText(r.daysPerSweep);
  }
  renderDayBar(rows);
}

function refreshText(days) {
  if (!days) return "never refreshes";
  if (days <= 1.05) return "full refresh daily";
  return "full refresh every " + days.toFixed(1) + " days";
}

// A ceiling the owner typed is staged exactly as a slider is. An empty
// field means no ceiling, which is a change like any other -- and is NOT
// zero, which would read as "never search this".
function stageCap(id, input) {
  const raw = input.value.trim();
  const value = raw === "" ? null : Number(raw);
  const current = (budgetById[id] || {}).maxCallsPerDay ?? null;

  if (value === current) delete pendingCaps[id];
  else pendingCaps[id] = value;

  input.classList.toggle("pending", id in pendingCaps);
  renderSaveBar();
  schedulePreview();
}

function renderSaveBar() {
  const n = new Set([...Object.keys(pending), ...Object.keys(pendingCaps)]).size;
  const bar = document.getElementById("savebar");
  bar.hidden = n === 0;
  document.getElementById("savebarCount").textContent =
    n + (n === 1 ? " unsaved change" : " unsaved changes");
}

function discardWeights() {
  pending = {};
  pendingCaps = {};
  previewSeq++;            // abandon any answer still in flight
  renderSaveBar();
  loadWatches();
}

async function openConfirm() {
  // Asked, not computed: the allocator is the only thing that knows what a
  // new set of weights does to everyone's share.
  const res = await fetch("/admin/api/watches/budget/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ weights: pending, caps: pendingCaps }),
  });
  if (!res.ok) { alert("Could not work out what those changes would do."); return; }
  const { budgetSplit } = await res.json();

  const rows = budgetSplit
    .map((after) => ({ after, before: budgetById[after.id] }))
    .filter((r) => r.before && r.before.callsPerDay !== r.after.callsPerDay);

  document.getElementById("confirmList").innerHTML = rows.length
    ? rows.map((r) => {
        const dir = r.after.callsPerDay > r.before.callsPerDay ? "up" : "down";
        return '<div class="chg"><span class="who2">' + esc(r.after.name) + "</span>" +
          '<span class="was">' + r.before.callsPerDay + "/day</span>" +
          '<span class="was">&rarr;</span>' +
          '<span class="now ' + dir + '">' + r.after.callsPerDay + "/day</span></div>";
      }).join("")
    : '<div class="chg"><span class="who2">No watch ends up with a different share.</span></div>';

  document.getElementById("confirmOverlay").classList.add("open");
}

function closeConfirm() {
  document.getElementById("confirmOverlay").classList.remove("open");
}

async function applyWeights() {
  const btn = document.getElementById("applyBtn");
  btn.disabled = true;
  try {
    const res = await fetch("/admin/api/watches/budget", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ weights: pending, caps: pendingCaps }),
    });
    if (!res.ok) { alert("Could not save those changes."); return; }
    pending = {};
    pendingCaps = {};
    closeConfirm();
    renderSaveBar();
    await loadWatches();
  } finally {
    btn.disabled = false;
  }
}

function renderBudget(rows) {
  document.getElementById("budgetRows").innerHTML = rows.map((r) => \`
    <tr><td>\${esc(r.name)}</td><td>\${r.weight}</td><td>\${r.callsPerDay}</td><td>\${r.estimatedDaysToFirstSweep ?? "—"}</td></tr>\`).join("");
}

/* -------------------------------------------------------------------- form */
function addCityRow(code, nearby) {
  const div = document.createElement("div");
  div.className = "cityRow";
  div.innerHTML = '<div class="ac"><input type="text" class="cityCode" autocomplete="off" placeholder="Search a city or airport"></div>' +
    '<label class="inline" style="margin:0;"><input type="checkbox" class="cityNearby"' + (nearby ? " checked" : "") + '> nearby</label>' +
    '<button type="button" onclick="this.parentElement.remove()">remove</button>';
  document.getElementById("cityRows").appendChild(div);
  const input = div.querySelector(".cityCode");
  attachPicker(input);
  if (code) setAirport(input, code);
}

function toggleDestType() {
  const type = document.querySelector('input[name="destType"]:checked').value;
  document.getElementById("citiesSection").style.display = type === "cities" ? "block" : "none";
  document.getElementById("countrySection").style.display = type === "country" ? "block" : "none";
}

function openForm(id) {
  document.getElementById("watchForm").reset();
  document.getElementById("cityRows").innerHTML = "";
  document.getElementById("watchId").value = "";
  document.getElementById("formTitle").textContent = id ? "Edit watch" : "New watch";
  const originInput = document.getElementById("origin");
  setAirport(originInput, "");

  const watch = id ? watches.find((w) => w.id === id) : null;
  if (watch) {
    document.getElementById("watchId").value = watch.id;
    setAirport(originInput, watch.origin);
    document.querySelector('input[name="destType"][value="' + watch.destinationType + '"]').checked = true;
    if (watch.destinationType === "country") document.getElementById("country").value = watch.country ?? "";
    else watch.cities.forEach((c) => addCityRow(c.code, c.nearby));
    document.getElementById("departStart").value = watch.departStart;
    document.getElementById("departEnd").value = watch.departEnd;
    document.getElementById("returnStart").value = watch.returnStart;
    document.getElementById("returnEnd").value = watch.returnEnd;
    document.getElementById("maxPriceCad").value = watch.maxPriceCad;
    document.getElementById("recipientEmail").value = watch.recipientEmail ?? "";
    document.getElementById("priorityWeight").value = watch.priorityWeight;
    document.getElementById("reportEverySearch").checked = watch.reportEverySearch;
    document.getElementById("alwaysLink").checked = watch.alwaysLink;
    document.getElementById("requireSaturdayArrival").checked = watch.requireSaturdayArrival;
    document.getElementById("medianThresholdPct").value = watch.medianThresholdPct ?? "";
    document.getElementById("poolType").value = watch.poolType ?? "";
  } else {
    addCityRow();
  }
  toggleDestType();
  document.getElementById("overlay").style.display = "flex";
}

function closeForm() { document.getElementById("overlay").style.display = "none"; }

let toastTimer;
function showToast(message) {
  const el = document.getElementById("toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3500);
}

async function submitForm(e) {
  e.preventDefault();
  const destType = document.querySelector('input[name="destType"]:checked').value;
  let destinations, nearbyCodes;
  if (destType === "country") {
    destinations = [document.getElementById("country").value];
    nearbyCodes = [];
  } else {
    const rows = [...document.querySelectorAll("#cityRows .cityRow")];
    const resolved = rows.map((r) => ({ code: codeOf(r.querySelector(".cityCode")), nearby: r.querySelector(".cityNearby").checked }));
    if (resolved.some((r) => !r.code)) return alert("Pick each destination from the list, or type a 3-letter code.");
    destinations = resolved.map((r) => r.code);
    nearbyCodes = resolved.filter((r) => r.nearby).map((r) => r.code);
  }

  const origin = codeOf(document.getElementById("origin"));
  if (!origin) return alert("Pick an origin from the list, or type a 3-letter code.");

  const medianVal = document.getElementById("medianThresholdPct").value;
  const body = {
    origin,
    destinationType: destType,
    destinations,
    nearbyCodes,
    departStart: document.getElementById("departStart").value,
    departEnd: document.getElementById("departEnd").value,
    returnStart: document.getElementById("returnStart").value,
    returnEnd: document.getElementById("returnEnd").value,
    maxPriceCad: Number(document.getElementById("maxPriceCad").value),
    recipientEmail: document.getElementById("recipientEmail").value || undefined,
    priorityWeight: Number(document.getElementById("priorityWeight").value),
    reportEverySearch: document.getElementById("reportEverySearch").checked,
    alwaysLink: document.getElementById("alwaysLink").checked,
    requireSaturdayArrival: document.getElementById("requireSaturdayArrival").checked,
    medianThresholdPct: medianVal ? Number(medianVal) : undefined,
    poolType: document.getElementById("poolType").value || undefined,
  };

  const id = document.getElementById("watchId").value;
  const res = await fetch(id ? "/admin/api/watches/" + id : "/admin/api/watches", {
    method: id ? "PUT" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) { alert("Error: " + (await res.json()).error); return; }
  const saved = await res.json();
  const savedId = id || saved.id;
  closeForm();
  await loadWatches();
  // Read the watch back out of the just-reloaded list rather than trusting
  // the submitted body, so the toast proves what the server actually wrote
  // to D1 -- not just what the form optimistically thinks it sent.
  const fresh = watches.find((w) => w.id === savedId);
  showToast(fresh
    ? \`Saved — flight link \${fresh.alwaysLink ? "on" : "off"} · every-search reports \${fresh.reportEverySearch ? "on" : "off"}\`
    : "Saved");
}

async function pauseResume(id, makeActive) {
  await fetch("/admin/api/watches/" + id + "/" + (makeActive ? "resume" : "pause"), { method: "POST" });
  loadWatches();
}
async function runNow(id) {
  await fetch("/admin/api/watches/" + id + "/run-now", { method: "POST" });
  alert("Ran one check for this watch.");
  loadWatches();
}
async function deleteWatchRow(id) {
  await fetch("/admin/api/watches/" + id, { method: "DELETE" });
  loadWatches();
}

async function loadSettings() {
  const res = await fetch("/admin/api/settings");
  const { watchAllFlights } = await res.json();
  document.getElementById("watchAllFlights").checked = watchAllFlights;
}
async function toggleWatchAllFlights(checked) {
  await fetch("/admin/api/settings", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ watchAllFlights: checked }),
  });
}

attachPicker(document.getElementById("origin"));
document.getElementById("watchForm").addEventListener("submit", submitForm);
document.getElementById("overlay").addEventListener("click", (e) => { if (e.target.id === "overlay") closeForm(); });
loadWatches();
loadRequests();
loadSettings();
</script>
</body>
</html>`;
}
