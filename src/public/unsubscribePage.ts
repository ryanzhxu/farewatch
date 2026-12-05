import { escapeHtml } from "../lib/email";

// Soft consumer theme, signed off 2026-12-04. DM Sans is loaded from Google
// Fonts here because this is a web page; the alert email cannot use a webfont
// and falls back to a system sans stack.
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
  :root {
    --bg: #EEF3F0; --surface: #FFFFFF; --ink: #10233F;
    --muted: #6B7C93; --rule: #DDE6E0; --accent: #0FBF8F;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; background: var(--bg); color: var(--ink);
    font-family: "DM Sans", system-ui, -apple-system, Segoe UI, sans-serif;
    display: flex; align-items: center; justify-content: center;
    min-height: 100vh; padding: 24px;
  }
  .card {
    background: var(--surface); border: 1px solid var(--rule); border-radius: 18px;
    padding: 32px 28px; max-width: 460px; width: 100%;
  }
  .mast { display: flex; align-items: center; gap: 8px; margin-bottom: 28px; }
  .dot { width: 12px; height: 12px; border-radius: 6px; background: var(--accent); }
  .mast span { font-weight: 700; font-size: 14px; }
  h1 { font-size: 24px; line-height: 1.25; margin: 0 0 10px; letter-spacing: -0.3px; }
  p { color: var(--muted); font-size: 14px; line-height: 1.5; margin: 0 0 14px; }
  .route { font-size: 20px; font-weight: 700; margin: 18px 0 4px; }
  .meta { font-size: 13px; color: var(--muted); }
  form { margin-top: 24px; }
  button {
    width: 100%; border: 0; border-radius: 999px; background: var(--accent);
    color: #fff; font-family: inherit; font-weight: 700; font-size: 14px;
    padding: 14px 20px; cursor: pointer;
  }
  .fine { font-size: 12px; margin-top: 14px; margin-bottom: 0; }
</style>
</head>
<body><div class="card">
  <div class="mast"><div class="dot"></div><span>farewatch</span></div>
  ${body}
</div></body>
</html>`;

export function renderUnsubscribeConfirm(
  token: string,
  watch: { origin: string; cities: { code: string }[]; name: string }
): string {
  const dest = watch.cities.length === 1 ? watch.cities[0].code : `${watch.cities.length} destinations`;
  return SHELL(
    "Unsubscribe",
    `<h1>Stop watching this route?</h1>
  <p>You'll get no further emails about it. Nothing else changes, and you can ask to be added again any time.</p>
  <div class="route">${escapeHtml(watch.origin)} → ${escapeHtml(dest)}</div>
  <div class="meta">${escapeHtml(watch.name)}</div>
  <form method="POST" action="/u/${encodeURIComponent(token)}">
    <button type="submit">Yes, unsubscribe me</button>
  </form>
  <p class="fine">Nothing has happened yet — this only takes effect when you press the button.</p>`
  );
}

export function renderUnsubscribeDone(): string {
  return SHELL(
    "Unsubscribed",
    `<h1>You're unsubscribed.</h1>
  <p>Farewatch has stopped watching that route for you and removed your address from it. You won't hear from us about it again.</p>
  <p class="fine">Sent in error? Reply to any previous Farewatch email and we'll set it back up.</p>`
  );
}
