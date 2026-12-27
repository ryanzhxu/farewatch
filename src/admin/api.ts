import type { Env } from "../env";
import { toCurrency } from "../lib/currency";
import { buildSimplePool, buildWeekendPool, simplePoolSize } from "../jobs/watchPool";
import { runWatchOnce } from "../jobs/watchRunner";
import { allocateCallsPerTick, type WeightedWatch } from "../lib/watchBudget";
import { sweepCallCost } from "../jobs/calendarPlan";
import { CALENDAR_SCREENING_ENABLED, CRON_HOURS, tickIndexForHour, CALLS_PER_ACCOUNT_PER_DAY, SERPAPI_ACCOUNT_COUNT } from "../config";
import { listAllWatches, getWatch, createWatch, updateWatch, setWatchActive, setWatchWeight, setWatchMaxCallsPerDay, MAX_PRIORITY_WEIGHT, deleteWatch, type WatchInput } from "../lib/watches";
import { searchAirports } from "../lib/airportSearch";
import { pendingRequests, approveRequest, rejectRequest, committedCallsPerSweep, createRequest, callsPerSweepFor, MAX_REQUEST_CALLS_PER_SWEEP } from "../lib/requests";
import { getWatchAllFlights, setWatchAllFlights } from "../lib/settings";
import { CALLS_PER_TICK } from "../config";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function badRequest(message: string): Response {
  return jsonResponse({ error: message }, 400);
}

/**
 * Reads {weights: {id: n}} and refuses the lot if any one is wrong.
 *
 * 1 to MAX_PRIORITY_WEIGHT: zero would mean "never search this", which Pause
 * already says properly and reversibly.
 */
interface BudgetEdit {
  weights: Record<string, number>;
  caps: Record<string, number | null>;
}

/** A ceiling above the whole day's budget limits nothing, so it is refused
 *  rather than stored as a number that reads like a setting and is not. */
const MAX_DAILY_CEILING = CALLS_PER_ACCOUNT_PER_DAY * SERPAPI_ACCOUNT_COUNT;

async function readBudgetEdit(request: Request): Promise<BudgetEdit | string> {
  const body = (await request.json().catch(() => null)) as
    { weights?: unknown; caps?: unknown } | null;
  if (!body) return "missing body";

  const weights: Record<string, number> = {};
  const rawWeights = body.weights;
  if (rawWeights && typeof rawWeights === "object" && !Array.isArray(rawWeights)) {
    for (const [id, value] of Object.entries(rawWeights as Record<string, unknown>)) {
      const weight = Number(value);
      if (!Number.isInteger(weight) || weight < 1 || weight > MAX_PRIORITY_WEIGHT) {
        return `Weight must be a whole number from 1 to ${MAX_PRIORITY_WEIGHT}.`;
      }
      weights[id] = weight;
    }
  }

  const caps: Record<string, number | null> = {};
  const rawCaps = body.caps;
  if (rawCaps && typeof rawCaps === "object" && !Array.isArray(rawCaps)) {
    for (const [id, value] of Object.entries(rawCaps as Record<string, unknown>)) {
      // null and "" both mean "no ceiling" -- an emptied field. Zero does
      // NOT: that would read as "never search this", which Pause says
      // properly and reversibly.
      if (value === null || value === "") { caps[id] = null; continue; }
      const cap = Number(value);
      if (!Number.isInteger(cap) || cap < 1 || cap > MAX_DAILY_CEILING) {
        return `A daily cap must be a whole number from 1 to ${MAX_DAILY_CEILING}, or blank.`;
      }
      caps[id] = cap;
    }
  }

  return { weights, caps };
}

function parseWatchInput(body: any): WatchInput | string {
  // `name` is deliberately not required. The form stopped asking for one on
  // 2026-12-09: it duplicated the recipient address, which is what the card
  // shows anyway, and every owner-created watch needed one invented.
  const required = ["origin", "destinationType", "destinations", "departStart", "departEnd", "returnStart", "returnEnd", "maxPriceCad", "priorityWeight"];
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
    // The address it mails, or a readable stand-in for the owner's own.
    // Stored rather than derived at read time because older rows have names
    // that were typed by hand and should keep them.
    name: body.name || body.recipientEmail || "(owner)",
    origin: body.origin,
    destinationType: body.destinationType,
    destinations: body.destinations,
    nearbyCodes: body.nearbyCodes,
    departStart: body.departStart,
    departEnd: body.departEnd,
    returnStart: body.returnStart,
    returnEnd: body.returnEnd,
    maxPriceCad: body.maxPriceCad,
    // Undefined, not "CAD": the admin form has no currency field, and a hard
    // default here would reset a EUR watch to dollars every time the owner
    // edited anything else about it. updateWatch keeps the stored value.
    currency: body.currency === undefined ? undefined : toCurrency(body.currency),
    // Carried through at all, which they were not before: the admin form has
    // no inputs for them, so every save wrote the defaults over whatever was
    // stored -- a one-way watch silently became a return.
    alwaysLink: body.alwaysLink === undefined ? undefined : Boolean(body.alwaysLink),
    tripType: body.tripType === "one_way" ? "one_way" : "return",
    tripLengthMin: body.tripLengthMin == null ? null : Number(body.tripLengthMin),
    tripLengthMax: body.tripLengthMax == null ? null : Number(body.tripLengthMax),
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

/**
 * Rejects anything that could not become a watch.
 *
 * Without this the queue fills with rows that fail only at approval time,
 * when the reviewer has already decided to say yes -- the worst moment to
 * discover the data is unusable.
 */
export function validateRequestInput(v: Record<string, unknown> | null): string | null {
  if (!v) return "malformed body";
  const str = (k: string) => (typeof v[k] === "string" ? (v[k] as string).trim() : "");
  const code = /^[A-Za-z]{3}$/;

  // Deliberately loose: one @ with something either side. Anything stricter
  // rejects valid addresses, and the real test is whether mail arrives.
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(str("email"))) return "a valid email is required";
  if (!code.test(str("origin"))) return "origin must be an airport code";

  const dests = Array.isArray(v.destinations) ? (v.destinations as unknown[]) : [];
  if (dests.length === 0) return "at least one destination is required";
  if (!dests.every((d) => typeof d === "string" && code.test(d))) return "destinations must be airport codes";

  const dates = ["departStart", "departEnd", "returnStart", "returnEnd"] as const;
  for (const k of dates) if (!/^\d{4}-\d{2}-\d{2}$/.test(str(k))) return `${k} must be a date`;
  if (str("departEnd") < str("departStart")) return "the departure window ends before it starts";
  if (str("returnEnd") < str("returnStart")) return "the return window ends before it starts";
  if (str("returnStart") < str("departStart")) return "the return window starts before departure";

  const cap = Number(v.maxPriceCad);
  if (!Number.isFinite(cap) || cap <= 0) return "a price cap above zero is required";

  return null;
}

export async function handleAdminApi(request: Request, env: Env, path: string): Promise<Response | null> {
  // The owner's "watch all flights" override, read by the checkbox above the
  // watch cards and by every search the runner evaluates.
  if (path === "/admin/api/settings" && request.method === "GET") {
    return jsonResponse({ watchAllFlights: await getWatchAllFlights(env) });
  }
  if (path === "/admin/api/settings" && request.method === "POST") {
    const body = (await request.json().catch(() => null)) as { watchAllFlights?: unknown } | null;
    if (!body || typeof body.watchAllFlights !== "boolean") return badRequest("watchAllFlights must be a boolean");
    await setWatchAllFlights(env, body.watchAllFlights);
    return jsonResponse({ watchAllFlights: body.watchAllFlights });
  }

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
        perDay: MAX_DAILY_CEILING,
        pendingTotal: requests.reduce((sum, r) => sum + r.callsPerSweep, 0),
      },
    });
  }

  // Where the subscribe form posts. Deliberately under /admin for now: a
  // public route here would start collecting strangers' names, emails and
  // travel dates before a privacy policy exists, which is the one thing the
  // public page is waiting on.
  if (path === "/admin/api/requests" && request.method === "POST") {
    const input = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const problem = validateRequestInput(input);
    if (problem) return jsonResponse({ error: problem }, 400);

    // Priced BEFORE it is queued. A request that cannot be afforded should be
    // refused while the person is still looking at the form and can narrow
    // their dates -- not discovered at approval time, when the reviewer has
    // already decided to say yes.
    const cost = callsPerSweepFor({
      id: "quote",
      origin: String(input!.origin).toUpperCase(),
      cities: (input!.destinations as string[]).map((code) => ({ code: code.toUpperCase(), nearby: false })),
      departStart: String(input!.departStart),
      departEnd: String(input!.departEnd),
      returnStart: String(input!.returnStart),
      returnEnd: String(input!.returnEnd),
      maxPriceCad: Number(input!.maxPriceCad),
      currency: "CAD",
      requireSaturdayArrival: false,
      medianThresholdPct: null,
      poolType: null,
      reportEverySearch: false,
      tripType: (input!.tripType === "one_way" ? "one_way" : "return"),
      tripLengthMin: input!.tripLengthMin === undefined || input!.tripLengthMin === null ? null : Number(input!.tripLengthMin),
      tripLengthMax: input!.tripLengthMax === undefined || input!.tripLengthMax === null ? null : Number(input!.tripLengthMax),
    });
    if (cost > MAX_REQUEST_CALLS_PER_SWEEP) {
      return jsonResponse({
        error: `That search would cost ${cost} checks per sweep, and the limit is ${MAX_REQUEST_CALLS_PER_SWEEP}. Please narrow your dates or your trip length.`,
      }, 400);
    }

    const id = await createRequest(env, input as never);
    return jsonResponse({ id });
  }

  if (path.startsWith("/admin/api/requests/") && request.method === "POST") {
    const requestId = path.slice("/admin/api/requests/".length).split("/")[0];
    const verb = path.endsWith("/approve") ? "approve" : path.endsWith("/reject") ? "reject" : null;
    if (!verb) return jsonResponse({ error: "unknown action" }, 404);
    try {
      if (verb === "approve") {
        // Checked again here, not just in the UI: the reviewer may have
        // approved something else from another tab since the page loaded,
        // and the last thing this should do is silently push the fleet
        // further over budget than the number the reviewer actually saw.
        const [committed, pending] = await Promise.all([committedCallsPerSweep(env), pendingRequests(env)]);
        const req = pending.find((r) => r.id === requestId);
        if (req && committed + req.callsPerSweep > MAX_DAILY_CEILING) {
          return jsonResponse({
            error: `Approving this would need ${committed + req.callsPerSweep} calls/day, more than the ${MAX_DAILY_CEILING} available today.`,
          }, 409);
        }
        const watchId = await approveRequest(env, requestId);
        return jsonResponse({ watchId });
      }
      await rejectRequest(env, requestId);
      return jsonResponse({ ok: true });
    } catch (err) {
      return jsonResponse({ error: String(err instanceof Error ? err.message : err) }, 409);
    }
  }

  // Both the live split and the preview go through this, so what the
  // confirmation dialog promises and what the sweep then does cannot drift.
  const budgetFor = async (
    overrides: Record<string, number> = {},
    capOverrides: Record<string, number | null> = {}
  ) => {
    const watches = await listAllWatches(env);
    const active = watches.filter((w) => w.active);
    const poolSizeOf = (w: typeof active[number]) =>
      w.poolType === null ? simplePoolSize(w) : buildWeekendPool(w, new Date()).length;
    const costOf = (w: typeof active[number]) => sweepCallCost(w, CALENDAR_SCREENING_ENABLED, (x) => poolSizeOf(x as typeof w));
    const weighted: WeightedWatch[] = active.map((w) => ({
      id: w.id,
      weight: overrides[w.id] ?? w.priorityWeight,
      maxPerDay: w.id in capOverrides ? capOverrides[w.id] : w.maxCallsPerDay,
      poolSize: costOf(w),
    }));

    // Summed over the day's real ticks rather than read off one of them. The
    // allocator rotates who gets the leftover call, so a single tick is not a
    // seventh of the day -- quoting one and multiplying by seven would show
    // the slider moving numbers that do not match what actually runs.
    const perDay: Record<string, number> = {};
    for (const hour of CRON_HOURS) {
      const tick = allocateCallsPerTick(weighted, CALLS_PER_TICK, tickIndexForHour(hour));
      for (const [id, calls] of Object.entries(tick)) perDay[id] = (perDay[id] ?? 0) + calls;
    }

    const budgetSplit = active.map((w) => {
      // Against the real cost under the watch's actual strategy, so the
      // estimate matches what the sweep will do rather than the cartesian
      // pool it no longer prices.
      const sweepCost = costOf(w);
      const callsPerDay = perDay[w.id] ?? 0;
      return {
        id: w.id,
        name: w.name,
        weight: w.priorityWeight,
        callsPerDay,
        // What the search would spend if it could run in full every day. The
        // slider is meaningless without it: 7/day is generous for a watch
        // wanting 7 and starvation for one wanting 40.
        wantsPerDay: sweepCost,
        // Shown so a watch wanting 16 and getting 1 reads as a decision
        // rather than as the budget squeezing it.
        maxCallsPerDay: w.id in capOverrides ? capOverrides[w.id] : w.maxCallsPerDay,
        daysPerSweep: callsPerDay > 0 ? sweepCost / callsPerDay : null,
        estimatedDaysToFirstSweep: callsPerDay > 0 ? Math.ceil(sweepCost / callsPerDay) : null,
      };
    });
    return { watches, budgetSplit };
  };

  if (path === "/admin/api/watches" && request.method === "GET") {
    return jsonResponse(await budgetFor());
  }

  /**
   * What the split WOULD be. Writes nothing.
   *
   * The dialog has to say "25/day becomes 31/day" for every watch, including
   * the ones nobody touched -- one slider moves everyone's share. Only the
   * allocator knows those numbers, and it lives here, so the page asks
   * rather than reimplementing it and drifting.
   */
  if (path === "/admin/api/watches/budget/preview" && request.method === "POST") {
    const edit = await readBudgetEdit(request);
    if (typeof edit === "string") return badRequest(edit);
    return jsonResponse(await budgetFor(edit.weights, edit.caps));
  }

  /**
   * Saves the whole set at once.
   *
   * One request per slider would leave a half-applied split behind a dropped
   * connection, describing neither what was asked for nor what is stored.
   * Validation runs over every entry before anything is written.
   */
  if (path === "/admin/api/watches/budget" && request.method === "POST") {
    const edit = await readBudgetEdit(request);
    if (typeof edit === "string") return badRequest(edit);
    for (const [id, weight] of Object.entries(edit.weights)) await setWatchWeight(env, id, weight);
    for (const [id, cap] of Object.entries(edit.caps)) await setWatchMaxCallsPerDay(env, id, cap);
    return jsonResponse({ ok: true });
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
      const body = (await request.json()) as Record<string, unknown>;
      const input = parseWatchInput(body);
      if (typeof input === "string") return badRequest(input);

      // An editing form only carries the fields it shows. The admin form has
      // never had trip-length or trip-type inputs, and since 2026-12-09 it
      // has not had a name either -- so a plain save was quietly writing null
      // over all three. In production that turned a one-way watch into a
      // return and took it from 6 calls a sweep to over a thousand.
      //
      // Absent means "leave it"; an explicit null still clears it.
      const existing = await getWatch(env, id);
      if (existing) {
        if (!("name" in body)) input.name = existing.name;
        if (!("tripType" in body)) input.tripType = existing.tripType;
        if (!("tripLengthMin" in body)) input.tripLengthMin = existing.tripLengthMin;
        if (!("tripLengthMax" in body)) input.tripLengthMax = existing.tripLengthMax;
        if (!("currency" in body)) input.currency = undefined;
        if (!("alwaysLink" in body)) input.alwaysLink = undefined;
      }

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
