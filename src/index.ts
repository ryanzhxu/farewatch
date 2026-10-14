import type { Env } from "./env";
import { runCxWatch } from "./jobs/cxWatch";
import { runHkgWatchTick } from "./jobs/hkgWatch";
import { runWeekendRotationTick } from "./jobs/weekendRotation";

export function hourToSlot(hour: number): "hkg" | "weekend" {
  const slots: Record<number, "hkg" | "weekend"> = {
    0: "weekend",
    3: "weekend",
    7: "weekend",
    10: "weekend",
    14: "weekend",
    17: "hkg",
    21: "hkg",
  };
  if (!(hour in slots)) throw new Error(`no slot configured for hour ${hour}`);
  return slots[hour];
}

export default {
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const hour = new Date(controller.scheduledTime).getUTCHours();
    const slot = hourToSlot(hour);
    ctx.waitUntil(
      (slot === "hkg" ? runHkgWatchTick(env) : runWeekendRotationTick(env)).catch((err: unknown) =>
        console.error(`${slot} tick failed`, err)
      )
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
