import { WORDMARK_PX, WORDMARK_DOT_PX } from "../lib/brand";

/**
 * /privacy -- design PR-A, chosen 2026-12-07 over a card layout.
 *
 * Deliberately plain: headings and rules, no cards, nothing tinted. This is
 * the one screen where looking like a designed marketing surface works
 * against you; someone who came here suspicious wants a document.
 *
 * Every claim below is one the code can be checked against -- what the form
 * stores, PRICE_CHECK_RETENTION_DAYS, and what eraseByToken deletes. If any
 * of those change, this page is wrong and has to change with them.
 *
 * Providers are described by role and never named: Ryan's decision, same
 * date. test/hostSplit.test.ts holds that line.
 */
const SECTIONS: { heading: string; bullets?: string[]; body?: string[] }[] = [
  {
    heading: "What we keep",
    bullets: [
      "Your email address.",
      "The search you asked for: airports, your date window, one way or return, trip length, price cap.",
      "A cookie noting which of two signup page designs you were shown, for 90 days. It says nothing about who you are.",
    ],
  },
  {
    heading: "How long it is kept",
    bullets: [
      "Your email address and your searches: until you unsubscribe.",
      "Fare history &mdash; a route, a date and a price, with no person attached: one year.",
    ],
  },
  {
    heading: "Deleting it",
    body: [
      "The Unsubscribe link at the foot of every email opens a page with one button. Pressing it deletes your email address, every search you asked for, and any request still waiting &mdash; immediately, and for good. There is no confirmation step and no way to undo it.",
      "Fare history stays. It is a route and a price with nobody attached, and every other search depends on it.",
    ],
  },
  {
    heading: "Asking",
    body: ["Reply to any Farewatch email."],
  },
];

/** Shown so a reader can tell at a glance whether they are looking at today's terms. */
const UPDATED = "Updated 27 December 2026";

export function renderPrivacyPage(): string {
  const sections = SECTIONS.map(
    ({ heading, bullets, body }) => `
    <section>
      <h2>${heading}</h2>
      ${bullets ? `<ul>${bullets.map((b) => `<li>${b}</li>`).join("")}</ul>` : ""}
      ${(body ?? []).map((p) => `<p>${p}</p>`).join("")}
    </section>`
  ).join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Privacy · Farewatch</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Crect width='64' height='64' rx='18' fill='%230FBF8F'/%3E%3Ctext x='32' y='43' font-family='DM Sans,Helvetica,Arial,sans-serif' font-size='30' font-weight='700' fill='white' text-anchor='middle'%3Efw%3C/text%3E%3C/svg%3E">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;700&display=swap" rel="stylesheet">
<style>
  :root { --bg:#EEF3F0; --ink:#10233F; --muted:#6B7C93; --rule:#DDE6E0;
          --accent:#0FBF8F; --mint-ink:#097050; --faint:#8E9CAC; }
  * { box-sizing: border-box; }
  body { margin:0; padding:40px 18px 72px; background:var(--bg); color:var(--ink);
         font-family:"DM Sans", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
         font-size:14px; line-height:1.55; }
  .col { max-width:560px; margin:0 auto; }
  .mast { display:flex; align-items:center; gap:8px; margin-bottom:32px; }
  .dot { width:${WORDMARK_DOT_PX}px; height:${WORDMARK_DOT_PX}px; border-radius:${WORDMARK_DOT_PX / 2}px; background:var(--accent); }
  .mast span { font-weight:700; font-size:${WORDMARK_PX}px; letter-spacing:-.2px; }
  .mast .w { color:var(--mint-ink); }
  h1 { font-size:36px; line-height:1.15; letter-spacing:-.8px; margin:0 0 8px; }
  @media (max-width:560px) { h1 { font-size:28px; } body { padding-top:28px; } }
  .updated { color:var(--faint); font-size:12px; letter-spacing:.3px; margin:0 0 30px; }
  /* The rule belongs to the section above it, so the last one has no trailing
     line sitting under the final paragraph. */
  section + section { border-top:1px solid var(--rule); padding-top:26px; }
  section { padding-bottom:26px; }
  h2 { font-size:11px; font-weight:700; letter-spacing:1.3px; text-transform:uppercase;
       color:var(--mint-ink); margin:0 0 12px; }
  p { margin:0 0 14px; }
  p:last-child { margin-bottom:0; }
  ul { margin:0; padding-left:18px; }
  li { margin-bottom:9px; }
  li:last-child { margin-bottom:0; }
  .back { display:inline-block; margin-top:10px; color:var(--mint-ink); font-size:13px; }
</style>
</head>
<body>
<div class="col">
  <div class="mast"><span class="dot"></span><span>fare<span class="w">watch</span></span></div>
  <h1>Privacy</h1>
  <p class="updated">${UPDATED}</p>
  ${sections}
  <a class="back" href="/">&larr; Back to Farewatch</a>
</div>
</body>
</html>`;
}
