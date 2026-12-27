import type { Env } from "./env";
import { runCxWatch } from "./jobs/cxWatch";
import { runHkgWatchTick } from "./jobs/hkgWatch";
import { runShowcaseSeed } from "./jobs/showcaseSeed";
import { PREVIEW_EMAILS } from "./lib/emailPreview";
import { renderAlertEmail, sendAlert } from "./lib/email";
import { runWatchesTick } from "./jobs/watchRunner";
import { hcPing } from "./hcPing";
import { findWatchByUnsubscribeToken, eraseByToken } from "./lib/watches";
import { renderUnsubscribeConfirm, renderUnsubscribeDone, renderUnsubscribeInvalid } from "./public/unsubscribePage";
import { renderSubscribePage } from "./public/subscribePage";
import { renderClassicSubscribePage } from "./public/subscribePageClassic";
import { chooseVariant, variantCookie, recordAb } from "./public/designSplit";
import { renderPrivacyPage } from "./public/privacyPage";
import { handleEditRoute } from "./public/edit";
import { handlePwaAsset } from "./admin/pwa";
import { handlePublicPwaAsset } from "./public/pwa";
import { searchAirports } from "./lib/airportSearch";
import { getTickerDeals } from "./lib/showcaseDeals";
import { ogImageResponse } from "./lib/ogImage";

// The admin surface lives on its own hostname; farewatch.ryanxu.dev is the
// public site. The workers.dev host is admin too, so scripts and tests have
// a way in that does not depend on DNS.
const ADMIN_HOSTS = ["admin.farewatch.ryanxu.dev", "farewatch.rxlab.workers.dev"];

// Hostnames that serve the public site. Anything under /admin is 404 here:
// separation should be visible, not merely password-gated.
const PUBLIC_HOSTS = ["farewatch.ryanxu.dev"];


import { checkBasicAuth, secretsMatch } from "./admin/auth";
import { renderLoginPage } from "./admin/loginPage";
import {
  issueSession, verifySession, sessionCookie, clearedSessionCookie, readSessionCookie,
} from "./admin/session";
import { recordAuthFailure, isLockedOut, clearAuthFailures, callerIp, retryAfterSeconds, recordAttempt, attemptsExceeded } from "./lib/authThrottle";
import { handlePublicRequestSubmission } from "./public/submit";
import { handleAdminApi } from "./admin/api";
import { renderAdminPage } from "./admin/page";
import { pruneOldData, expirePastWatches } from "./jobs/pruneOldData";

const html = (body: string, status = 200, extra: Record<string, string> = {}) =>
  new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", ...extra } });

export default {
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    // Still inside waitUntil, so the handler returns immediately as before --
    // the pings just bracket the same work. The catch is preserved: a failing
    // tick is logged AND reported, rather than only logged where nothing reads it.
    ctx.waitUntil(
      (async () => {
        await hcPing(env, "start");
        try {
          await runWatchesTick(env);
          // Housekeeping runs on the midnight tick only. Every tick would be
          // four pointless DELETEs six times a day; once is enough to bound
          // growth. Deliberately AFTER the sweep and in its own try, so a
          // failing prune can never cost a tick of fare checking.
          if (new Date().getUTCHours() === 0) {
            try {
              // Before the prune, and in the same guarded block: a watch whose
              // dates have passed should stop spending the budget on the very
              // next sweep, not whenever someone notices.
              const expired = await expirePastWatches(env);
              if (expired > 0) console.log("expired watches", expired);
              const pruned = await pruneOldData(env);
              if (pruned.priceChecks > 0) console.log("pruned", JSON.stringify(pruned));
            } catch (err: unknown) {
              console.error("prune failed", err);
            }
          }
          await hcPing(env, "0");
        } catch (err: unknown) {
          console.error("watches tick failed", err);
          await hcPing(env, "1", String(err));
        }
      })(),
    );
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // Unsubscribe is the one public surface, and it is matched BEFORE the
    // admin-host normalisation below -- otherwise /u/<token> would be rewritten
    // to /admin/u/<token> on the custom domain and demand a password that the
    // recipient, who is not the owner, has no reason to possess.
    //
    // GET renders a confirmation page and changes nothing; only POST acts. Mail
    // clients and security scanners prefetch links, so a GET that unsubscribed
    // would quietly cut people off via their own inbox.
    const unsubscribe = url.pathname.match(/^\/u\/([A-Za-z0-9_-]{8,64})$/);

    if (unsubscribe) {
      const token = unsubscribe[1];
      if (request.method === "POST") {
        const done = await eraseByToken(env, token);
        if (!done) return new Response(renderUnsubscribeInvalid(), { status: 404, headers: { "Content-Type": "text/html; charset=utf-8" } });
        return new Response(renderUnsubscribeDone(), { headers: { "Content-Type": "text/html; charset=utf-8" } });
      }
      const watch = await findWatchByUnsubscribeToken(env, token);
      if (!watch) return new Response(renderUnsubscribeInvalid(), { status: 404, headers: { "Content-Type": "text/html; charset=utf-8" } });
      return new Response(renderUnsubscribeConfirm(token, watch), {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }

    // Matched BEFORE the admin-host normalisation below, for the same reason
    // /u/ is: on a custom domain every path is rewritten under /admin, so the
    // RUN_TOKEN gate here was unreachable and these endpoints silently served
    // the admin page instead of running anything. RUN_TOKEN is the gate for
    // them -- they must not also demand the admin password, or the token
    // would be decorative.
    if (url.pathname.startsWith("/run/")) {
      const ip = callerIp(request);
      if (await isLockedOut(env, ip)) {
        return new Response("too many attempts", {
          status: 429,
          headers: { "Retry-After": String(retryAfterSeconds) },
        });
      }
      if (!(await secretsMatch(url.searchParams.get("token") ?? "", env.RUN_TOKEN))) {
        await recordAuthFailure(env, ip);
        return new Response("unauthorized", { status: 401 });
      }
      await clearAuthFailures(env, ip);
    }
    if (url.pathname === "/run/cx-watch") {
      await runCxWatch(env);
      return new Response("ok");
    }
    if (url.pathname === "/run/hkg-watch") {
      await runHkgWatchTick(env);
      return new Response("ok");
    }
    // Refreshes the homepage ticker's seeded routes (src/lib/showcaseRoutes.ts).
    // Manual only, same as cx-watch/hkg-watch above -- it spends from the same
    // shared SerpApi budget a real watch would otherwise use, so it only runs
    // when Ryan asks for it, never on the cron.
    if (url.pathname === "/run/showcase-seed") {
      const result = await runShowcaseSeed(env);
      return new Response(`seeded ${result.seeded}, skipped ${result.skipped}`);
    }
    // Sends one email per shape the watch runner can produce -- see
    // PREVIEW_EMAILS -- each through the real renderer, so previewing cannot
    // drift from what clients receive. Always to your own inbox, and no
    // SerpApi quota is touched. `?only=<n>` sends just one of them.
    if (url.pathname === "/run/test-email") {
      // One by default. Sending all five on every bare call meant checking a
      // single layout change cost five emails in the owner's inbox, so the
      // noisy option is now the deliberate one: ?all=1.
      const only = url.searchParams.get("only");
      const chosen =
        url.searchParams.get("all") !== null
          ? PREVIEW_EMAILS
          : PREVIEW_EMAILS.slice(Number(only ?? 0), Number(only ?? 0) + 1);
      if (chosen.length === 0) {
        return new Response(`no such preview; 0-${PREVIEW_EMAILS.length - 1}`, { status: 400 });
      }
      for (const { fields } of chosen) {
        const { subject, html } = renderAlertEmail(fields);
        await sendAlert(env, subject, html);
      }
      return new Response(`sent ${chosen.length}: ${chosen.map((c) => c.label).join(", ")}`);
    }
    // Home-screen install assets. Matched before BOTH the public-host block
    // and the admin gate: the manifest and icons must answer without a
    // password, or iOS silently installs a screenshot and the site name
    // instead of the app. Each host gets its own manifest/icons so the two
    // installed apps carry different names and colours, not just different
    // paths under one identity.
    if (ADMIN_HOSTS.includes(url.hostname)) {
      const asset = handlePwaAsset(url.pathname);
      if (asset) return asset;
    }
    if (PUBLIC_HOSTS.includes(url.hostname)) {
      const asset = handlePublicPwaAsset(url.pathname);
      if (asset) return asset;
    }

    // On the admin hostname every path is implicitly under /admin (the domain
    // IS the admin surface) -- normalise so "/" means the page and
    // "/api/watches" means "/admin/api/watches", reusing the same
    // path-matching logic as the workers.dev/admin route.
    const isAdminHost = ADMIN_HOSTS.includes(url.hostname);

    // The public site. Served before the admin normalisation so the root is
    // the form rather than a redirect to a login nobody out here can pass.
    if (PUBLIC_HOSTS.includes(url.hostname)) {
      if (url.pathname === "/" || url.pathname === "/subscribe") {
        const { variant, isNew } = chooseVariant(request);
        const render = variant === "a" ? renderClassicSubscribePage : renderSubscribePage;
        if (isNew) await recordAb(env, variant, "view");
        // no-store: a cached copy would pin every visitor behind it to one design.
        return html(render(await getTickerDeals(env)), 200, {
          "Cache-Control": "private, no-store",
          ...(isNew ? { "Set-Cookie": variantCookie(variant) } : {}),
        });
      }
      // The link-preview card social platforms fetch for og:image/twitter:image --
      // static, so it's served before anything that needs the request's state.
      if (url.pathname === "/og-image.png") {
        return ogImageResponse();
      }
      // Linked from the form and from the footer of every alert, so it has to
      // live on the host those links point at and ask for nothing.
      if (url.pathname === "/privacy") {
        return html(renderPrivacyPage());
      }
      // The subscriber's own edit surface. Gated by the code from their
      // email, never by the admin password.
      const edited = await handleEditRoute(request, env, url.pathname);
      if (edited) return edited;
      // Where the form posts. Public by necessity -- the people filling it in
      // have no password -- so it carries its own abuse limit.
      // The type-ahead. Reads a bundled dataset, touches neither D1 nor
      // SerpApi, so it costs nothing and needs no gate.
      if (url.pathname === "/api/airports" && request.method === "GET") {
        const q = url.searchParams.get("q") ?? "";
        return new Response(JSON.stringify({ airports: searchAirports(q, 8) }), {
          headers: { "Content-Type": "application/json" },
        });
      }

      if (url.pathname === "/api/requests" && request.method === "POST") {
        return handlePublicRequestSubmission(request, env);
      }
      // No admin surface on a public hostname at all.
      if (url.pathname === "/admin" || url.pathname.startsWith("/admin/")) {
        return new Response("not found", { status: 404 });
      }
    }
    const adminPath =
      isAdminHost && !url.pathname.startsWith("/admin") ? `/admin${url.pathname === "/" ? "" : url.pathname}` : url.pathname;

    if (isAdminHost || adminPath.startsWith("/admin")) {
      const ip = callerIp(request);

      // The login page itself must be reachable without a session, or there
      // is no way to get one.
      if (adminPath === "/admin/login" && request.method === "GET") {
        return html(renderLoginPage());
      }

      if (adminPath === "/admin/login" && request.method === "POST") {
        if (await isLockedOut(env, ip)) {
          return html(
            renderLoginPage("Too many attempts. Try again in about 15 minutes.", true),
            429,
            { "Retry-After": String(retryAfterSeconds) }
          );
        }
        const form = await request.formData().catch(() => null);
        const given = String(form?.get("password") ?? "");
        if (!(await secretsMatch(given, env.ADMIN_PASSWORD))) {
          await recordAuthFailure(env, ip);
          return html(renderLoginPage("That password is not right."), 401);
        }
        await clearAuthFailures(env, ip);
        return new Response(null, {
          status: 302,
          headers: { Location: "/", "Set-Cookie": sessionCookie(await issueSession(env.ADMIN_PASSWORD)) },
        });
      }

      if (adminPath === "/admin/logout") {
        return new Response(null, {
          status: 302,
          headers: { Location: "/admin/login", "Set-Cookie": clearedSessionCookie() },
        });
      }
      // Checked BEFORE the password, and it applies even to a correct one.
      // Otherwise an attacker who guesses right on attempt 500 simply walks
      // in, and the limit protects nothing.
      if (await isLockedOut(env, ip)) {
        return new Response("too many attempts", {
          status: 429,
          headers: { "Retry-After": String(retryAfterSeconds) },
        });
      }
      // A session cookie OR Basic auth. Basic is still accepted so scripts
      // and curl keep working, but WWW-Authenticate is never sent: that
      // header is what makes a browser show its own dialog, which is the
      // thing the login page replaces and which can never display a lockout.
      const authed =
        (await verifySession(readSessionCookie(request), env.ADMIN_PASSWORD)) ||
        (await checkBasicAuth(request.headers.get("Authorization"), env.ADMIN_PASSWORD));

      if (!authed) {
        await recordAuthFailure(env, ip);
        // An API caller wants a status code; a person wants the login page.
        if (adminPath.startsWith("/admin/api/")) {
          return new Response(JSON.stringify({ error: "unauthorized" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(null, { status: 302, headers: { Location: "/admin/login" } });
      }
      await clearAuthFailures(env, ip);
      // Admin-gated preview of the public subscribe page. Deliberately NOT a
      // public route: the page collects a stranger's name, email and travel
      // dates, and the standing decision is that it stays unlaunched until a
      // privacy policy and a deletion path exist.
      if (adminPath === "/admin/preview/subscribe") {
        return new Response(renderSubscribePage(), { headers: { "Content-Type": "text/html; charset=utf-8" } });
      }
      if (adminPath.startsWith("/admin/api/")) {
        const response = await handleAdminApi(request, env, adminPath);
        return response ?? new Response("not found", { status: 404 });
      }
      return new Response(renderAdminPage(), { headers: { "Content-Type": "text/html" } });
    }

    return new Response("farewatch worker is running");
  },
};
