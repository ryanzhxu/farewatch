import type { Env } from "./env";
import { runCxWatch } from "./jobs/cxWatch";
import { runHkgWatchTick } from "./jobs/hkgWatch";
import { runWeekendRotationTick } from "./jobs/weekendRotation";

export default {
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runWeekendRotationTick(env).catch((err: unknown) => console.error("weekend_rotation tick failed", err)));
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
    if (url.pathname === "/run/hkg-watch") {
      await runHkgWatchTick(env);
      return new Response("ok");
    }
    if (url.pathname === "/run/weekend-rotation") {
      await runWeekendRotationTick(env);
      return new Response("ok");
    }
    return new Response("cheap-flights-tracker worker is running");
  },
};
