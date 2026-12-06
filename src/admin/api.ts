import type { Env } from "../env";
import { buildSimplePool, buildWeekendPool, simplePoolSize } from "../jobs/watchPool";
import { runWatchOnce } from "../jobs/watchRunner";
import { allocateCallsPerTick, type WeightedWatch } from "../lib/watchBudget";
import { sweepCallCost } from "../jobs/calendarPlan";
import { CALENDAR_SCREENING_ENABLED } from "../config";
import { listAllWatches, createWatch, updateWatch, setWatchActive, deleteWatch, type WatchInput } from "../lib/watches";
import { searchAirports } from "../lib/airportSearch";
import { pendingRequests, approveRequest, rejectRequest, committedCallsPerSweep } from "../lib/requests";
import { CALLS_PER_TICK } from "../config";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function badRequest(message: string): Response {
  return jsonResponse({ error: message }, 400);
}

function parseWatchInput(body: any): WatchInput | string {
  const required = ["name", "origin", "destinationType", "destinations", "departStart", "departEnd", "returnStart", "returnEnd", "maxPriceCad", "priorityWeight"];
  for (const key of required) {
    if (body?.[key] === undefined || body[key] === null) return `missing field: ${key}`;
  }
  if (body.destinationType !== "cities" && body.destinationType !== "country") {
    return `destinationType must be "cities" or "country", got: ${body.destinationType}`;
  }
  if (!Array.isArray(body.destinations) || body.destinations.length === 0) {
    return "destinations must be a non-empty array";
  }
  return {
    name: body.name,
    origin: body.origin,
    destinationType: body.destinationType,
    destinations: body.destinations,
    nearbyCodes: body.nearbyCodes,
    departStart: body.departStart,
    departEnd: body.departEnd,
    returnStart: body.returnStart,
    returnEnd: body.returnEnd,
    maxPriceCad: body.maxPriceCad,
    recipientEmail: body.recipientEmail,
    bccEmail: body.bccEmail,
    priorityWeight: body.priorityWeight,
    requireSaturdayArrival: body.requireSaturdayArrival,
    medianThresholdPct: body.medianThresholdPct,
    poolType: body.poolType,
    reportEverySearch: body.reportEverySearch,
  };
}

// Max rows a single lookup will return. "a" matches hundreds of airports, and
// a type-ahead that ships hundreds of rows per keystroke is a bug, not a
// feature -- the picker only ever shows a handful.
const AIRPORT_RESULT_CAP = 10;

export async function handleAdminApi(request: Request, env: Env, path: string): Promise<Response | null> {
  // Airport type-ahead for the origin/destination pickers. Reads a bundled
  // dataset (src/lib/airportData.ts), so it touches neither D1 nor SerpApi and
  // costs nothing per call.
  if (path === "/admin/api/airports" && request.method === "GET") {
    const params = new URL(request.url).searchParams;
    const requested = Number(params.get("limit"));
    const limit = Number.isFinite(requested) && requested > 0 ? Math.min(requested, AIRPORT_RESULT_CAP) : AIRPORT_RESULT_CAP;
    return jsonResponse({ airports: searchAirports(params.get("q") ?? "", limit) });
  }

  // The review queue. Every pending ask is quoted in calls/sweep, and the
  // capacity figures let the reviewer see whether approving one fits inside
  // the budget BEFORE committing it -- approval activates the watch
  // immediately, so there is no undo that costs nothing.
  if (path === "/admin/api/requests" && request.method === "GET") {
    const [requests, committed] = await Promise.all([
      pendingRequests(env),
      committedCallsPerSweep(env),
    ]);
    return jsonResponse({
      requests,
      capacity: {
        committed,
        perTick: CALLS_PER_TICK,
        pendingTotal: requests.reduce((sum, r) => sum + r.callsPerSweep, 0),
      },
    });
  }

  if (path.startsWith("/admin/api/requests/") && request.method === "POST") {
    const requestId = path.slice("/admin/api/requests/".length).split("/")[0];
    const verb = path.endsWith("/approve") ? "approve" : path.endsWith("/reject") ? "reject" : null;
    if (!verb) return jsonResponse({ error: "unknown action" }, 404);
    try {
      if (verb === "approve") {
        const watchId = await approveRequest(env, requestId);
        return jsonResponse({ watchId });
      }
      await rejectRequest(env, requestId);
      return jsonResponse({ ok: true });
    } catch (err) {
      return jsonResponse({ error: String(err instanceof Error ? err.message : err) }, 409);
    }
  }

  if (path === "/admin/api/watches" && request.method === "GET") {
    const watches = await listAllWatches(env);
    const active = watches.filter((w) => w.active);
    const poolSizeOf = (w: typeof active[number]) =>
      w.poolType === null ? simplePoolSize(w) : buildWeekendPool(w, new Date()).length;
    const costOf = (w: typeof active[number]) => sweepCallCost(w, CALENDAR_SCREENING_ENABLED, (x) => poolSizeOf(x as typeof w));
    const weighted: WeightedWatch[] = active.map((w) => ({ id: w.id, weight: w.priorityWeight, poolSize: costOf(w) }));
    const allocation = allocateCallsPerTick(weighted, CALLS_PER_TICK);
    const budgetSplit = active.map((w) => {
      // Against the real cost under the watch's actual strategy, so the
      // estimate matches what the sweep will do rather than the cartesian
      // pool it no longer prices.
      const sweepCost = costOf(w);
      const callsPerDay = (allocation[w.id] ?? 0) * 7;
      return {
        id: w.id,
        name: w.name,
        weight: w.priorityWeight,
        callsPerDay,
        estimatedDaysToFirstSweep: callsPerDay > 0 ? Math.ceil(sweepCost / callsPerDay) : null,
      };
    });
    return jsonResponse({ watches, budgetSplit });
  }

  if (path === "/admin/api/watches" && request.method === "POST") {
    const body = await request.json();
    const input = parseWatchInput(body);
    if (typeof input === "string") return badRequest(input);
    const id = await createWatch(env, input);
    return jsonResponse({ id }, 201);
  }

  const idMatch = path.match(/^\/admin\/api\/watches\/([^/]+)(\/(pause|resume|run-now))?$/);
  if (idMatch) {
    const id = idMatch[1];
    const action = idMatch[3];

    if (!action && request.method === "PUT") {
      const body = await request.json();
      const input = parseWatchInput(body);
      if (typeof input === "string") return badRequest(input);
      await updateWatch(env, id, input);
      return jsonResponse({ ok: true });
    }
    if (!action && request.method === "DELETE") {
      await deleteWatch(env, id);
      return jsonResponse({ ok: true });
    }
    if (action === "pause" && request.method === "POST") {
      await setWatchActive(env, id, false);
      return jsonResponse({ ok: true });
    }
    if (action === "resume" && request.method === "POST") {
      await setWatchActive(env, id, true);
      return jsonResponse({ ok: true });
    }
    if (action === "run-now" && request.method === "POST") {
      await runWatchOnce(env, id);
      return jsonResponse({ ok: true });
    }
  }

  return null;
}
