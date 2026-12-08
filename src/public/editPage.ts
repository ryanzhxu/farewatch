import { escapeHtml } from "../lib/email";
import { WORDMARK_PX, WORDMARK_DOT_PX } from "../lib/brand";
import type { Watch } from "../lib/watches";

/**
 * Design X-A, chosen 2026-12-07: a gate, then the form.
 *
 * The gate shows nothing about the search -- not the route, not the dates,
 * not the address. Anything that follows the link (a mail scanner, a preview
 * fetcher, whoever a leaked URL reaches) learns only that the link is real.
 * X-B, which showed the search greyed out behind the code field, was rejected
 * for exactly that reason.
 */
const SHELL = (title: string, body: string) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Farewatch</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;700&display=swap" rel="stylesheet">
<style>
  :root { --bg:#EEF3F0; --surface:#FFFFFF; --ink:#10233F; --muted:#6B7C93;
          --rule:#DDE6E0; --accent:#0FBF8F; --mint-ink:#097050;
          --warn:#B4531F; --warn-bg:#FCEFE4; --tint:#DFF3EC; }
  * { box-sizing: border-box; }
  body { margin:0; padding:40px 18px 64px; background:var(--bg); color:var(--ink);
         font-family:"DM Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
         font-size:14px; }
  .col { max-width:480px; margin:0 auto; }
  .mast { display:flex; align-items:center; gap:8px; margin-bottom:28px; }
  .dot { width:${WORDMARK_DOT_PX}px; height:${WORDMARK_DOT_PX}px; border-radius:${WORDMARK_DOT_PX / 2}px; background:var(--accent); }
  .mast span { font-weight:700; font-size:${WORDMARK_PX}px; letter-spacing:-.2px; }
  .mast .w { color:var(--mint-ink); }
  .card { background:var(--surface); border:1px solid var(--rule); border-radius:18px;
          padding:24px 22px; }
  .eyebrow { color:var(--mint-ink); font-size:10px; letter-spacing:1.4px; font-weight:700;
             margin:0 0 10px; }
  h1 { font-size:22px; line-height:1.2; letter-spacing:-.4px; margin:0 0 8px; }
  p.said { color:var(--muted); font-size:13px; line-height:1.5; margin:0 0 18px; }
  label { display:block; font-size:12px; font-weight:700; margin:0 0 14px; }
  input { font-family:inherit; font-size:14px; width:100%; margin-top:6px;
          padding:12px 14px; border:1px solid var(--rule); border-radius:12px;
          color:var(--ink); background:#fff; }
  input:focus { outline:2px solid var(--accent); outline-offset:1px; }
  .row { display:flex; gap:12px; }
  .row > div { flex:1; min-width:0; }
  button { width:100%; margin-top:6px; padding:14px 24px; font-family:inherit;
           font-size:13px; font-weight:700; color:var(--ink); background:var(--accent);
           border:0; border-radius:999px; cursor:pointer; }
  .err { background:var(--warn-bg); color:var(--warn); font-size:12.5px; font-weight:700;
         border-radius:10px; padding:11px 13px; margin:0 0 16px; line-height:1.5; }
  .ok { background:var(--tint); color:var(--mint-ink); font-size:12.5px; font-weight:700;
        border-radius:10px; padding:11px 13px; margin:0 0 16px; line-height:1.5; }
  .fine { color:var(--muted); font-size:11px; line-height:1.5; margin:16px 0 0; }
  .fine a { color:var(--mint-ink); }
</style>
</head>
<body><div class="col">
  <div class="mast"><span class="dot"></span><span>fare<span class="w">watch</span></span></div>
  ${body}
</div></body>
</html>`;

export function renderEditGate(token: string, problem?: string): string {
  return SHELL(
    "Edit your search",
    `<form class="card" method="POST" action="/edit/${escapeHtml(token)}">
    <p class="eyebrow">EDIT YOUR SEARCH</p>
    <h1>Enter the code from your email</h1>
    ${problem ? `<p class="err">${escapeHtml(problem)}</p>` : ""}
    <label for="passcode">CODE
      <input id="passcode" name="passcode" autocomplete="off" autocapitalize="characters"
             spellcheck="false" autofocus></label>
    <button type="submit">Continue</button>
    <p class="fine">It is printed in any Farewatch email you have had, under the links at the bottom.</p>
  </form>`
  );
}

const nights = (w: Watch) => {
  if (w.tripLengthMin == null || w.tripLengthMax == null) return { len: "", flex: "" };
  return { len: String(w.tripLengthMin), flex: String(w.tripLengthMax) };
};

/**
 * The code is carried in a hidden field and checked again on save, so the
 * gate is not merely decorative: posting straight to /save without it writes
 * nothing. That is also why there is no session or cookie here -- the one
 * secret is re-presented on the only request that changes anything.
 */
export function renderEditForm(
  token: string,
  passcode: string,
  watch: Watch,
  message?: { text: string; ok: boolean }
): string {
  const { len, flex } = nights(watch);
  const oneWay = watch.tripType === "one_way";

  return SHELL(
    "Edit your search",
    `<form class="card" method="POST" action="/edit/${escapeHtml(token)}/save">
    <input type="hidden" name="passcode" value="${escapeHtml(passcode)}">
    <p class="eyebrow">${escapeHtml(watch.origin)} &rarr; ${escapeHtml(watch.cities[0]?.code ?? "")}</p>
    <h1>Change this search</h1>
    <p class="said">The route stays as it is. A different route is a new search &mdash;
      ask for one on the home page.</p>
    ${message ? `<p class="${message.ok ? "ok" : "err"}">${escapeHtml(message.text)}</p>` : ""}

    <div class="row">
      <div><label>Depart any time from
        <input type="date" name="departStart" value="${escapeHtml(watch.departStart)}"></label></div>
      <div><label>…up to
        <input type="date" name="departEnd" value="${escapeHtml(watch.departEnd)}"></label></div>
    </div>

    ${oneWay ? "" : `<div class="row">
      <div><label>Shortest trip (nights)
        <input type="number" name="tripLengthMin" min="1" value="${escapeHtml(len)}"></label></div>
      <div><label>Longest trip (nights)
        <input type="number" name="tripLengthMax" min="1" value="${escapeHtml(flex)}"></label></div>
    </div>`}

    <label>Tell me under (${escapeHtml(watch.currency)})
      <input type="number" name="maxPriceCad" min="1" value="${watch.maxPriceCad}"></label>

    <button type="submit">Save changes</button>
    <p class="fine">Or <a href="/u/${escapeHtml(token)}">stop watching this search entirely</a>.</p>
  </form>`
  );
}
