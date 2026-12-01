import type { Env } from "./env";
import { runCxWatch } from "./jobs/cxWatch";
import { runHkgWatchTick } from "./jobs/hkgWatch";
import { renderAlertEmail, sendAlert } from "./lib/email";
import { runWatchesTick } from "./jobs/watchRunner";
import { hcPing } from "./hcPing";
import { checkBasicAuth } from "./admin/auth";
import { handleAdminApi } from "./admin/api";
import { renderAdminPage } from "./admin/page";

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

    // On the admin.ryanxu.dev custom domain, every path is implicitly under
    // /admin (the domain IS the admin surface) -- normalize so "/" means the
    // page and "/api/watches" means "/admin/api/watches", reusing the same
    // path-matching logic as the workers.dev/admin route.
    const isAdminHost = url.hostname === "admin.ryanxu.dev";
    const adminPath =
      isAdminHost && !url.pathname.startsWith("/admin") ? `/admin${url.pathname === "/" ? "" : url.pathname}` : url.pathname;

    if (isAdminHost || adminPath.startsWith("/admin")) {
      if (!checkBasicAuth(request.headers.get("Authorization"), env.ADMIN_PASSWORD)) {
        return new Response("unauthorized", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="admin"' } });
      }
      if (adminPath.startsWith("/admin/api/")) {
        const response = await handleAdminApi(request, env, adminPath);
        return response ?? new Response("not found", { status: 404 });
      }
      return new Response(renderAdminPage(), { headers: { "Content-Type": "text/html" } });
    }

    if (url.pathname.startsWith("/run/") && url.searchParams.get("token") !== env.RUN_TOKEN) {
      return new Response("unauthorized", { status: 401 });
    }
    if (url.pathname === "/run/cx-watch") {
      await runCxWatch(env);
      return new Response("ok");
    }
    if (url.pathname === "/run/hkg-watch") {
      await runHkgWatchTick(env);
      return new Response("ok");
    }
    // Sample "deal found" email with fabricated data, always sent to your own
    // inbox (default `to` in sendAlert) -- for previewing the template without
    // touching real SerpApi quota or any friend's inbox.
    if (url.pathname === "/run/test-email") {
      const { subject, html } = renderAlertEmail({
        jobLabel: "YVR to YYZ",
        origin: "YVR",
        destination: "YYZ",
        dateOut: "2026-12-21",
        dateIn: "2027-01-08",
        price: 299,
        isDeal: true,
        dealPct: 38,
        medianPrice: 482,
        departureTime: "2026-12-21 06:05",
        arrivalTime: "2026-12-21 14:20",
        returnDepartureTime: "2027-01-08 18:10",
        returnArrivalTime: "2027-01-08 21:45",
      });
      await sendAlert(env, subject, html);
      return new Response("ok");
    }
    return new Response("cheap-flights-tracker worker is running");
  },
};
