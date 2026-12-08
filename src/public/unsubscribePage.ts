import { escapeHtml } from "../lib/email";
import { WORDMARK_PX, WORDMARK_DOT_PX } from "../lib/brand";

// Soft consumer theme, signed off 2026-12-04. DM Sans is loaded from Google
// Fonts here because this is a web page; the alert email cannot use a webfont
// and falls back to a system sans stack.
const SHELL = (title: string, body: string) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Farewatch</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='18' fill='%230FBF8F'/%3E%3Ctext x='32' y='43' font-family='DM Sans,Helvetica,Arial,sans-serif' font-size='30' font-weight='700' fill='white' text-anchor='middle'%3Efw%3C/text%3E%3C/svg%3E">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;700&display=swap" rel="stylesheet">
<style>
  :root {
    --bg: #EEF3F0; --surface: #FFFFFF; --ink: #10233F;
    --muted: #6B7C93; --rule: #DDE6E0; --accent: #0FBF8F;
    /* Navy ON mint: white is 2.37:1 and fails AA, navy is 6.65:1. */
    --accent-ink: #10233F; --mint-ink: #097050;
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
  .dot { width:${WORDMARK_DOT_PX}px; height:${WORDMARK_DOT_PX}px; border-radius:${WORDMARK_DOT_PX / 2}px; background: var(--accent); }
  .mast span { font-weight: 700; font-size: ${WORDMARK_PX}px; letter-spacing: -.2px; }
  .mast .w { color: var(--mint-ink); }
  h1 { font-size: 24px; line-height: 1.25; margin: 0 0 10px; letter-spacing: -0.3px; }
  p { color: var(--muted); font-size: 14px; line-height: 1.5; margin: 0 0 14px; }
  .who { font-size: 16px; font-weight: 700; margin: 18px 0 4px; word-break: break-all; }
  .route { font-size: 20px; font-weight: 700; margin: 18px 0 4px; }
  .meta { font-size: 13px; color: var(--muted); }
  form { margin-top: 24px; }
  button {
    width: 100%; border: 0; border-radius: 999px; background: var(--accent);
    color: var(--accent-ink); font-family: inherit; font-weight: 700; font-size: 14px;
    padding: 14px 20px; cursor: pointer;
  }
  .fine { font-size: 12px; margin-top: 14px; margin-bottom: 0; }
</style>
</head>
<body><div class="card">
  <div class="mast"><span>fare<span class="w">watch</span></span></div>
  ${body}
</div></body>
</html>`;

/**
 * Design U-D, chosen 2026-12-07.
 *
 * Identifies the person by the address about to be deleted, and names no
 * route. The old page showed the watch's internal name -- "Friend watch:
 * ruther_yyz" -- which the owner wrote for himself and the recipient has
 * never seen.
 *
 * The route is deliberately absent, and that is a correctness point rather
 * than a tidiness one: this button deletes EVERY search the person has, not
 * just the one whose link they followed. Printing "YVR -> YYZ" implies the
 * action is scoped to that route, which is exactly the misunderstanding the
 * page exists to prevent.
 */
export function renderUnsubscribeConfirm(
  token: string,
  watch: { recipientEmail: string | null }
): string {
  // A watch that mails the owner has no recipient address. Rendering nothing
  // beats rendering "null" at someone.
  const who = watch.recipientEmail
    ? `<div class="who">${escapeHtml(watch.recipientEmail)}</div>`
    : "";

  return SHELL(
    "Unsubscribe",
    `<h1>Stop watching?</h1>
  <p>This will also permanently delete your email address and searches.</p>
  ${who}
  <form method="POST" action="/u/${encodeURIComponent(token)}">
    <button type="submit">Yes, stop watching</button>
  </form>`
  );
}

export function renderUnsubscribeDone(): string {
  return SHELL(
    "Unsubscribed",
    `<h1>Stopped.</h1>
  <p>Your email address and every search you asked for have been deleted.</p>`
  );
}

// A dead or already-used link. Deliberately says nothing about whether the
// token nearly matched, and offers a route back rather than a dead end --
// otherwise the recipient just emails Ryan, which is the thing the page
// exists to avoid.
export function renderUnsubscribeInvalid(): string {
  return SHELL(
    "Link not valid",
    `<h1>This link isn't valid.</h1>
  <p>It may already have been used, or the searches it belonged to are already deleted. Either way, that address is no longer being mailed.</p>
  <p class="fine">Still getting emails? Reply to one and we'll stop them by hand.</p>`
  );
}
