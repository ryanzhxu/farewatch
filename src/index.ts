import type { Env } from "./env";
import { runCxWatch } from "./jobs/cxWatch";
import { runLongWeekendScan } from "./jobs/longWeekendScanner";
import { runWeekendTripScan } from "./jobs/weekendTripScanner";

export default {
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      Promise.all([
        runCxWatch(env).catch((err) => console.error("cxWatch failed", err)),
        runLongWeekendScan(env).catch((err) => console.error("longWeekendScan failed", err)),
        runWeekendTripScan(env).catch((err) => console.error("weekendTripScan failed", err)),
      ]).then(() => undefined)
    );
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/run/") && url.searchParams.get("token") !== env.RUN_TOKEN) {
      return new Response("unauthorized", { status: 401 });
    }
    if (url.pathname === "/run/cx-watch") {
      await runCxWatch(env);
      return new Response("ok");
    }
    if (url.pathname === "/run/long-weekend") {
      await runLongWeekendScan(env);
      return new Response("ok");
    }
    if (url.pathname === "/run/weekend-trip") {
      await runWeekendTripScan(env);
      return new Response("ok");
    }
    return new Response("cheap-flights-tracker worker is running");
  },
};
