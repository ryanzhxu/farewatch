import type { Env } from "./env";
import { runCxWatch } from "./jobs/cxWatch";
import { runHkgWatchTick } from "./jobs/hkgWatch";
import { runWeekendRotationTick } from "./jobs/weekendRotation";
import { runFriendWatchTick } from "./jobs/friendWatch";
import { renderAlertEmail, sendAlert } from "./lib/email";
import { runWatchesTick } from "./jobs/watchRunner";
import { checkBasicAuth } from "./admin/auth";
import { handleAdminApi } from "./admin/api";
import { renderAdminPage } from "./admin/page";
import { listAllWatches, createWatch, setWatchActive } from "./lib/watches";
import { FRIEND_WATCHES, LONG_WEEKEND_SCAN, WEEKEND_TRIP_SCAN, SEARCH_WINDOW_END, ALERTS, CALLS_PER_TICK } from "./config";

// One-time, idempotent: converts today's hardcoded config into `watches` rows.
// Skips any name that's already present, so re-running is safe.
async function migrateWatchesFromConfig(env: Env): Promise<string[]> {
  const existing = await listAllWatches(env);
  const existingNames = new Set(existing.map((w) => w.name));
  const today = new Date().toISOString().slice(0, 10);
  const created: string[] = [];

  for (const fw of FRIEND_WATCHES) {
    const name = `Friend watch: ${fw.id}`;
    if (existingNames.has(name)) continue;
    const id = await createWatch(env, {
      name,
      origin: fw.origin,
      destinationType: "cities",
      destinations: [fw.destination],
      departStart: fw.departRange.start,
      departEnd: fw.departRange.end,
      returnStart: fw.returnRange.start,
      returnEnd: fw.returnRange.end,
      maxPriceCad: fw.maxPriceCad,
      recipientEmail: fw.email,
      bccEmail: ALERTS.toEmail,
      priorityWeight: CALLS_PER_TICK,
    });
    // Friend watches migrate active -- Ruther's was already live in the
    // pre-migration system (JOB_PAUSED.friendWatch = false).
    await setWatchActive(env, id, true);
    created.push(name);
  }

  const longWeekendName = "Long weekend scan";
  if (!existingNames.has(longWeekendName)) {
    await createWatch(env, {
      name: longWeekendName,
      origin: LONG_WEEKEND_SCAN.origin,
      destinationType: "cities",
      destinations: LONG_WEEKEND_SCAN.destinations,
      nearbyCodes: [],
      departStart: today,
      departEnd: SEARCH_WINDOW_END,
      returnStart: today,
      returnEnd: SEARCH_WINDOW_END,
      maxPriceCad: ALERTS.maxAlertPriceCad,
      priorityWeight: 1,
      medianThresholdPct: LONG_WEEKEND_SCAN.dealThresholdPct,
      poolType: "priority",
    });
    created.push(longWeekendName);
  }

  const weekendTripName = "Weekend trip scan";
  if (!existingNames.has(weekendTripName)) {
    await createWatch(env, {
      name: weekendTripName,
      origin: WEEKEND_TRIP_SCAN.origin,
      destinationType: "cities",
      destinations: WEEKEND_TRIP_SCAN.destinations.map((d) => d.code),
      nearbyCodes: WEEKEND_TRIP_SCAN.destinations.filter((d) => d.nearby).map((d) => d.code),
      departStart: today,
      departEnd: SEARCH_WINDOW_END,
      returnStart: today,
      returnEnd: SEARCH_WINDOW_END,
      maxPriceCad: WEEKEND_TRIP_SCAN.budgetCapCad,
      priorityWeight: 1,
      requireSaturdayArrival: true,
      medianThresholdPct: WEEKEND_TRIP_SCAN.dealThresholdPct,
      poolType: "regular",
    });
    created.push(weekendTripName);
  }

  return created;
}

export default {
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runWatchesTick(env).catch((err: unknown) => console.error("watches tick failed", err)));
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/admin")) {
      if (!checkBasicAuth(request.headers.get("Authorization"), env.ADMIN_PASSWORD)) {
        return new Response("unauthorized", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="admin"' } });
      }
      if (url.pathname.startsWith("/admin/api/")) {
        const response = await handleAdminApi(request, env, url.pathname);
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
    if (url.pathname === "/run/weekend-rotation") {
      await runWeekendRotationTick(env);
      return new Response("ok");
    }
    if (url.pathname === "/run/friend-watch") {
      await runFriendWatchTick(env);
      return new Response("ok");
    }
    if (url.pathname === "/run/migrate-watches") {
      const created = await migrateWatchesFromConfig(env);
      return new Response(JSON.stringify({ created }), { headers: { "Content-Type": "application/json" } });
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
