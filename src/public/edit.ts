import type { Env } from "../env";
import { findEditTarget } from "../lib/editAccess";
import { secretsMatch } from "../admin/auth";
import { recordAttempt, attemptsExceeded, retryAfterSeconds } from "../lib/authThrottle";
import { updateWatch, type Watch, type WatchInput } from "../lib/watches";
import { callsPerSweepFor, MAX_REQUEST_CALLS_PER_SWEEP } from "../lib/requests";
import { windowTooWide, MAX_PUBLIC_WINDOW_DAYS } from "./submit";
import { renderEditGate, renderEditForm } from "./editPage";

/**
 * A subscriber changing their own search, with no password and no account.
 *
 * The token in the link says WHICH search; the passcode says the person
 * holding the link also read the email it came in. Both are checked on every
 * request that writes, so posting straight at /save skips nothing.
 */

/**
 * Wrong codes allowed per search before it is shut for the window.
 *
 * Keyed on the TOKEN rather than the caller's address on purpose: one person
 * guessing at one search must not lock every other subscriber out of theirs,
 * and the thing worth protecting is the search, not the guesser.
 */
const MAX_CODE_ATTEMPTS = 10;

const html = (body: string, status = 200, extra: Record<string, string> = {}) =>
  new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8", ...extra } });

const DAY = 86_400_000;
const shift = (iso: string, days: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);

/** What the person typed, in the shape the watch stores. */
interface Submitted {
  departStart: string;
  departEnd: string;
  tripLengthMin: number | null;
  tripLengthMax: number | null;
  maxPriceCad: number;
}

/**
 * Every rule the public form applies, applied again here.
 *
 * An edit is a new ask about an existing search, so it cannot buy scope a
 * fresh request could not: the same 90-day window and the same per-sweep
 * ceiling. Returning the reason rather than a boolean means the page can say
 * what is wrong in the visitor's own terms.
 */
function problemWith(watch: Watch, next: Submitted): string | null {
  const { departStart, departEnd, tripLengthMin, tripLengthMax, maxPriceCad } = next;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(departStart) || !/^\d{4}-\d{2}-\d{2}$/.test(departEnd)) {
    return "Those dates do not look right.";
  }
  if (departEnd < departStart) return "The second date has to come after the first.";
  if (windowTooWide(departStart, departEnd)) {
    return `Please pick a departure window of up to ${MAX_PUBLIC_WINDOW_DAYS} days.`;
  }
  if (!Number.isFinite(maxPriceCad) || maxPriceCad < 1) return "Give a price to watch for.";

  const oneWay = watch.tripType === "one_way";
  if (!oneWay) {
    if (tripLengthMin == null || tripLengthMax == null || tripLengthMin < 1) {
      return "Give the shortest and longest trip you would take.";
    }
    if (tripLengthMax < tripLengthMin) return "The longest trip has to be at least the shortest.";
  }

  const cost = callsPerSweepFor({
    ...watch,
    departStart,
    departEnd,
    returnStart: oneWay ? departStart : shift(departStart, tripLengthMin ?? 0),
    returnEnd: oneWay ? departEnd : shift(departEnd, tripLengthMax ?? 0),
    maxPriceCad,
    tripLengthMin: oneWay ? null : tripLengthMin,
    tripLengthMax: oneWay ? null : tripLengthMax,
  });
  if (cost > MAX_REQUEST_CALLS_PER_SWEEP) {
    return "Please choose a shorter date range or a tighter trip length.";
  }
  return null;
}

function applied(watch: Watch, next: Submitted): WatchInput {
  const oneWay = watch.tripType === "one_way";
  return {
    name: watch.name,
    origin: watch.origin,
    destinationType: watch.destinationType,
    destinations: watch.cities.map((c) => c.code),
    nearbyCodes: watch.cities.filter((c) => c.nearby).map((c) => c.code),
    departStart: next.departStart,
    departEnd: next.departEnd,
    returnStart: oneWay ? next.departStart : shift(next.departStart, next.tripLengthMin ?? 0),
    returnEnd: oneWay ? next.departEnd : shift(next.departEnd, next.tripLengthMax ?? 0),
    maxPriceCad: next.maxPriceCad,
    recipientEmail: watch.recipientEmail ?? undefined,
    bccEmail: watch.bccEmail ?? undefined,
    priorityWeight: watch.priorityWeight,
    requireSaturdayArrival: watch.requireSaturdayArrival,
    tripType: watch.tripType,
    tripLengthMin: oneWay ? null : next.tripLengthMin,
    tripLengthMax: oneWay ? null : next.tripLengthMax,
    medianThresholdPct: watch.medianThresholdPct ?? undefined,
    poolType: watch.poolType ?? undefined,
    reportEverySearch: watch.reportEverySearch,
  };
}

const num = (form: FormData, key: string): number | null => {
  const raw = String(form.get(key) ?? "").trim();
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
};

/**
 * Handles /edit/<token> and /edit/<token>/save. Returns null when the path is
 * not ours, so the caller can carry on matching.
 */
export async function handleEditRoute(
  request: Request,
  env: Env,
  pathname: string
): Promise<Response | null> {
  const match = pathname.match(/^\/edit\/([A-Za-z0-9_-]{8,64})(\/save)?$/);
  if (!match) return null;

  const [, token, saving] = match;
  const target = await findEditTarget(env, token);
  // Identical answer for a token that never existed and one that has been
  // unsubscribed: neither should be distinguishable by probing.
  if (!target) return new Response("not found", { status: 404 });

  if (request.method === "GET") {
    if (saving) return new Response("not found", { status: 404 });
    return html(renderEditGate(token));
  }
  if (request.method !== "POST") return new Response("method not allowed", { status: 405 });

  const key = `edit:${token}`;
  if (await attemptsExceeded(env, key, MAX_CODE_ATTEMPTS)) {
    return html(
      renderEditGate(token, "Too many attempts. Try again in about 15 minutes."),
      429,
      { "Retry-After": String(retryAfterSeconds) }
    );
  }

  const form = await request.formData().catch(() => null);
  // Upper-cased and trimmed because the code is printed in capitals and gets
  // retyped by hand; a phone that helpfully lower-cases it must still work.
  const given = String(form?.get("passcode") ?? "").trim().toUpperCase();

  if (!(await secretsMatch(given, target.passcode))) {
    await recordAttempt(env, key);
    return html(renderEditGate(token, "That code is not right."), 401);
  }

  if (!saving) {
    return html(renderEditForm(token, target.passcode, target.watch));
  }

  const next: Submitted = {
    departStart: String(form?.get("departStart") ?? "").trim(),
    departEnd: String(form?.get("departEnd") ?? "").trim(),
    tripLengthMin: num(form!, "tripLengthMin"),
    tripLengthMax: num(form!, "tripLengthMax"),
    maxPriceCad: Number(form?.get("maxPriceCad") ?? NaN),
  };

  const problem = problemWith(target.watch, next);
  if (problem) {
    return html(renderEditForm(token, target.passcode, target.watch, { text: problem, ok: false }), 400);
  }

  await updateWatch(env, target.watch.id, applied(target.watch, next));

  // Re-read rather than echo what was posted: the page then shows what is
  // actually stored, which is the only thing worth confirming.
  const saved = await findEditTarget(env, token);
  return html(
    renderEditForm(token, target.passcode, saved?.watch ?? target.watch, {
      text: "Saved. This is what we are watching now.",
      ok: true,
    })
  );
}
