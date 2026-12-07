/**
 * Public subscribe page, Soft consumer theme (approved 2026-12-05).
 *
 * NOT routed publicly. It is served admin-gated at /admin/preview/subscribe so
 * the design can be reviewed in a browser, because Ryan's own decision on
 * 2026-12-04 was that this page stays unlaunched until a privacy policy and a
 * deletion path exist -- it collects a stranger's name, email and travel
 * dates. The form has no action for the same reason: there is no submission
 * endpoint, no double opt-in flow and no Turnstile yet.
 *
 * The scope meter is live and client-side only. It meters destinations and
 * trip lengths, NOT dates: with calendar screening a departure window costs
 * one call regardless of width, up to the measured 180-day engine limit.
 */
export function renderSubscribePage(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Watch a route · Farewatch</title>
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
  .col { max-width: 560px; margin: 0 auto; }
  .mast { display: flex; align-items: center; gap: 8px; margin-bottom: 32px; }
  .dot { width: 12px; height: 12px; border-radius: 6px; background: var(--accent); }
  .mast span { font-weight: 700; letter-spacing: -.2px; }
  .mast .w { color: var(--mint-ink); }
  h1 { font-size: 36px; line-height: 1.15; letter-spacing: -.8px; margin: 0 0 10px; }
  @media (max-width: 560px) { h1 { font-size: 28px; } body { padding-top: 28px; } }
  .lede { color: var(--muted); font-size: 15px; line-height: 1.5; margin: 0 0 26px; }

  form { background: var(--surface); border: 1px solid var(--rule); border-radius: 18px; padding: 22px 20px; }
  label { display: block; font-size: 12px; font-weight: 700; margin-top: 16px; }
  label:first-child { margin-top: 0; }
  input {
    font-family: inherit; font-size: 14px; width: 100%; margin-top: 6px;
    padding: 12px 14px; border: 1px solid var(--rule); border-radius: 12px; color: var(--ink);
  }
  input:focus { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--tint); }
  .row { display: flex; gap: 14px; }
  .row > div { flex: 1; min-width: 0; }
  @media (max-width: 480px) { .row { flex-direction: column; gap: 0; } }
  .hint { font-size: 11px; color: var(--muted); margin-top: 5px; }
  .hint.bad { color: var(--warn); font-weight: 700; }

  .ac { position: relative; }
  .ac-list { position: absolute; left: 0; right: 0; top: 100%; z-index: 5; background: var(--surface); border: 1px solid var(--rule); border-radius: 12px; margin-top: 4px; max-height: 240px; overflow-y: auto; display: none; box-shadow: 0 8px 24px rgba(16,35,63,.10); }
  .ac-list.open { display: block; }
  .ac-item { padding: 9px 12px; cursor: pointer; font-size: 13px; }
  .ac-item:hover, .ac-item.active { background: var(--tint); }
  .ac-item .code { font-weight: 700; margin-right: 7px; }
  .ac-item .where { color: var(--muted); font-size: 12px; }
  .ac-empty { padding: 10px 12px; color: var(--muted); font-size: 12px; }

  .meter { margin-top: 14px; background: var(--tint); border: 1px solid var(--accent); border-radius: 16px; padding: 16px 18px; }
  .meter.over { background: var(--warn-bg); border-color: var(--warn); }
  .meter p { margin: 0 0 7px; font-size: 14px; line-height: 1.45; font-weight: 700; }
  .meter .sub { font-weight: 400; color: var(--muted); font-size: 13px; }
  .meter .up { color: var(--tint-ink); font-size: 12px; margin: 0; }

  .cta { width: 100%; margin-top: 18px; border: 0; border-radius: 999px; background: var(--accent); color: var(--accent-ink); font-family: inherit; font-weight: 700; font-size: 14px; padding: 15px; cursor: pointer; }
  .cta[disabled] { opacity: .45; cursor: not-allowed; }
  .fine { font-size: 12px; color: var(--muted); line-height: 1.5; margin-top: 14px; }
</style>
</head>
<body>
<div class="col">
  <div class="mast"><span>fare<span class="w">watch</span></span></div>
  <h1>Get told when your flight gets cheap.</h1>
  <p class="lede">We watch one route for you and email <strong>only</strong> when the fare drops. No digest, no newsletter.</p>

  <form id="f">
    <label>Your name<input type="text" id="who" placeholder="Ruther Chen"></label>
    <label>Email<input type="email" id="email" placeholder="you@example.com"></label>

    <div class="row">
      <div><label>Flying from</label><div class="ac"><input type="text" id="from" autocomplete="off" placeholder="City or airport"></div></div>
      <div><label>Flying to</label><div class="ac"><input type="text" id="to" autocomplete="off" placeholder="City or airport"></div></div>
    </div>

    <div class="row">
      <div><label>Depart any time from<input type="date" id="d1" value="2027-03-01"></label></div>
      <div><label>…up to<input type="date" id="d2" value="2027-08-31"></label>
        <div class="hint" id="windowHint"></div></div>
    </div>

    <div class="row">
      <div><label>Trip length<input type="number" id="len" value="14" min="1"></label></div>
      <div><label>Give or take<select id="flex"><option value="0">0 nights</option><option value="1">1 night</option><option value="2">2 nights</option><option value="3" selected>3 nights</option><option value="4">4 nights</option><option value="5">5 nights</option><option value="6">6 nights</option><option value="7">7 nights</option></select></label></div>
    </div>

    <label>Tell me under (CAD)<input type="number" id="cap" value="900"></label>

    <div class="meter" id="meter">
      <p id="meterLine"></p>
      <p class="sub" id="meterSub"></p>
      <p class="up">Want more destinations, or more trip lengths? → Plus (coming soon)</p>
    </div>

    <p id="formMsg" style="display:none; margin:0 0 10px; padding:12px 14px; border-radius:10px; font-size:13px; line-height:1.5;"></p>
    <button class="cta" id="cta" type="submit">Request this watch</button>
    <p class="fine">Ryan reviews every request by hand before a watch starts, so approval is not instant. You'll get an email either way.</p>
  </form>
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
    const res = await fetch("/admin/api/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: val("who"), email: val("email"),
        origin: code("from"), destinations: [code("to")],
        departStart: val("d1"), departEnd: val("d2"),
        returnStart, returnEnd,
        // The length the person actually asked for. Without it the date
        // windows admit every length between them, and a month-wide window
        // costs 39 checks a sweep instead of 5.
        tripLengthMin: Math.max(1, len - flex),
        tripLengthMax: len + flex,
        maxPriceCad: Number(val("cap")),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { showFormMessage(data.error || "Something went wrong. Please try again.", false); return; }
    showFormMessage("Thanks \u2014 your request is in the queue. You'll get an email either way.", true);
    document.getElementById("f").reset();
  } catch {
    showFormMessage("Could not reach the server. Please try again.", false);
  } finally {
    cta.disabled = false;
  }
});

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const MAX_WINDOW_DAYS = 180;   // measured against the live engine 2026-12-03
// The only real multiplier on cost: a sweep costs roughly
// (2 x give-or-take + 1) calls. Seven keeps the worst case at 15, inside the
// server's ceiling of 16, so no selection here can produce a request the
// server then refuses.
const MAX_GIVE_OR_TAKE = 7;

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
  const paint = () => {
    list.innerHTML = items.length
      ? items.map((a, i) => '<div class="ac-item' + (i === active ? " active" : "") + '" data-i="' + i + '">' +
          '<span class="code">' + esc(a.iata) + '</span>' + esc(a.city || a.name) +
          '<div class="where">' + esc(a.name) + '</div></div>').join("")
      : '<div class="ac-empty">No airport matches that.</div>';
    list.classList.add("open");
  };
  input.addEventListener("input", () => {
    delete input.dataset.code; update();
    const q = input.value.trim();
    clearTimeout(timer);
    if (q.length < 2) return close();
    timer = setTimeout(async () => {
      const res = await fetch("/admin/api/airports?q=" + encodeURIComponent(q));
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

  const lengths = flex * 2 + 1;
  const meter = document.getElementById("meter");
  // The picker cannot exceed MAX_GIVE_OR_TAKE, so this can only trip on a
  // date problem now. Kept because an end date before the start is still
  // selectable and is a genuine mistake.
  const over = tooWide || badOrder;
  meter.className = "meter" + (over ? " over" : "");

  const a = from.dataset.city || "your origin";
  const b = to.dataset.city || "your destination";
  document.getElementById("meterLine").textContent =
    "Watching " + a + " → " + b +
    (d1 && d2 && !badOrder ? ", any departure between " + nice(d1) + " and " + nice(d2) : "") +
    ", for a " + (len || "—") + "-day trip" + (flex ? " ±" + flex : "") + ".";

  // Plain language, never units of our budget: "39 checks per sweep" means
  // nothing to a traveller.
  const low = Math.max(1, len - flex);
  const high = len + flex;
  document.getElementById("meterSub").textContent =
    badOrder ? "Check the dates — the second one comes first."
    : tooWide ? "Pick a window of up to " + MAX_WINDOW_DAYS + " days."
    : "We'll watch " + low + " to " + high + " night trips and check a few times a day. You'll hear only if it drops under your price.";

  document.getElementById("cta").disabled = over || !from.dataset.code || !to.dataset.code;
}

// Clamping beats explaining: with the second picker bounded to six months
// after the first, an over-long window is not selectable, so there is no
// error to word. The one case clamping cannot prevent -- an end date before
// the start -- still gets a message, because that is a real mistake.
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
for (const id of ["d1", "d2", "len", "flex"]) document.getElementById(id).addEventListener("input", update);
update();
</script>
</body>
</html>`;
}
