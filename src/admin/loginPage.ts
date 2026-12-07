import { escapeHtml } from "../lib/email";

/**
 * Design option A, chosen 2026-12-06: centred card, wordmark, one field.
 *
 * Exists so the lockout can be SEEN. The throttle has been live since the
 * repository went public, but behind the browser's Basic-auth dialog there
 * was no way to tell "wrong password" from "locked out for fifteen minutes",
 * and the dialog simply reappeared either way.
 */
export function renderLoginPage(message?: string, locked = false): string {
  const banner = message
    ? `<div class="${locked ? "locked" : "err"}">${escapeHtml(message)}</div>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in · Farewatch</title>
<style>
  :root { --bg:#EEF3F0; --surface:#FFFFFF; --ink:#10233F; --muted:#6B7C93;
          --rule:#DDE6E0; --accent:#0FBF8F; --mint:#097050;
          --warn:#9A5B00; --warn-bg:#FBEEDC; }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center;
         background:var(--bg); color:var(--ink); padding:24px;
         font-family:'DM Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif; }
  .card { width:100%; max-width:360px; background:var(--surface); border-radius:16px;
          padding:26px; box-shadow:0 10px 30px rgba(16,35,63,.07); }
  .brand { font-size:16px; font-weight:700; letter-spacing:-.2px; }
  .brand span { color:var(--mint); }
  .eyebrow { color:var(--mint); font-size:11px; letter-spacing:1.6px; margin:4px 0 16px; }
  label { display:block; font-size:10px; letter-spacing:.8px; color:var(--muted); margin-bottom:5px; }
  input { width:100%; padding:11px 12px; font-size:15px; font-family:inherit; color:var(--ink);
          border:1px solid var(--rule); border-radius:10px; background:#fff; }
  input:focus { outline:2px solid var(--accent); outline-offset:1px; }
  button { width:100%; margin-top:14px; padding:13px 24px; font-size:13px; font-weight:700;
           font-family:inherit; color:var(--ink); background:var(--accent);
           border:0; border-radius:999px; cursor:pointer; }
  button:disabled { background:var(--rule); color:var(--muted); cursor:not-allowed; }
  .err, .locked { background:var(--warn-bg); color:var(--warn); font-size:12px;
                  border-radius:10px; padding:11px 13px; margin-bottom:14px; line-height:1.5; }
  .locked { font-weight:700; }
  .fine { color:var(--muted); font-size:11px; line-height:1.5; margin:14px 0 0; }
</style>
</head>
<body>
  <form class="card" method="POST" action="/admin/login">
    <div class="brand">fare<span>watch</span></div>
    <div class="eyebrow">ADMIN</div>
    ${banner}
    <label for="password">PASSWORD</label>
    <input id="password" name="password" type="password" autocomplete="current-password"
           autofocus ${locked ? "disabled" : ""}>
    <button type="submit" ${locked ? "disabled" : ""}>Sign in</button>
    <p class="fine">This page is for the operator. There is nothing here for travellers.</p>
  </form>
</body>
</html>`;
}
