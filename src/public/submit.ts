import type { Env } from "../env";
import { toCurrency, isSupportedCurrency } from "../lib/currency";
import { createRequest, callsPerSweepFor, MAX_REQUEST_CALLS_PER_SWEEP } from "../lib/requests";
import { validateRequestInput } from "../admin/api";
import { callerIp, recordAttempt, attemptsExceeded, retryAfterSeconds } from "../lib/authThrottle";
import { recordSubmissionMetric, shapeOf } from "../lib/requestMetrics";
import { variantFromCookie, recordAb } from "./designSplit";

/**
 * How many requests one address may submit inside the throttle window.
 *
 * Generous for a person -- nobody legitimately asks for six watches in a
 * quarter of an hour -- and small enough that filling the queue by hand is
 * not worth anyone's time.
 */
const MAX_SUBMISSIONS_PER_IP = 5;

/**
 * The widest departure window a public visitor may ask for.
 *
 * NOT a budget limit -- 90 days is still a single calendar chunk, so the
 * worst case costs the same as 180 did. It is a scope decision: the owner
 * keeps the longer reach through the admin surface, where there is no such
 * cap, because an owner choosing to spend their own quota is a different
 * thing from a stranger doing it.
 */
export const MAX_PUBLIC_WINDOW_DAYS = 90;

/**
 * How many destinations a single public watch may name.
 *
 * The form itself only ever sends one, but a direct POST could send more --
 * each extra destination multiplies the sweep cost, so this is a budget
 * guard, not a UX limit.
 */
export const MAX_PUBLIC_DESTINATIONS = 2;

/**
 * How many watches one email address may have outstanding at once.
 *
 * Counts live watches plus still-pending requests, not rejected or expired
 * ones -- those spend nothing. Without this a single visitor could consume
 * the shared budget many times over.
 */
export const MAX_WATCHES_PER_EMAIL = 2;

export function windowTooWide(departStart: string, departEnd: string): boolean {
  const days =
    Math.floor((Date.parse(`${departEnd}T00:00:00Z`) - Date.parse(`${departStart}T00:00:00Z`)) / 86_400_000) + 1;
  return Number.isFinite(days) && days > MAX_PUBLIC_WINDOW_DAYS;
}

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...extra },
  });

/**
 * The public end of the subscribe form.
 *
 * Shares the admin path's validation and cost ceiling deliberately: two
 * copies of those rules would drift, and the one facing strangers is the one
 * that must not be the laxer of the pair.
 */
export async function handlePublicRequestSubmission(request: Request, env: Env): Promise<Response> {
  const ip = callerIp(request);
  const key = `submit:${ip}`;

  // Logged on every path out of here, accepted or not: the shape of what was
  // asked for, never who asked. This is the only record of what a REFUSED
  // submission looked like -- `requests` only remembers the ones that made
  // it through -- so a limit that is turning real visitors away shows up
  // here before anyone has to notice it by hand.
  const reject = async (input: Record<string, unknown> | null, reason: string, status = 400, cost: number | null = null) => {
    await recordSubmissionMetric(env, "rejected", shapeOf(input), reason, cost);
    return json({ error: reason }, status);
  };

  if (await attemptsExceeded(env, key, MAX_SUBMISSIONS_PER_IP)) {
    await recordSubmissionMetric(env, "rejected", shapeOf(null), "rate_limited", null);
    return json({ error: "Too many requests from here. Please try again later." }, 429, {
      "Retry-After": String(retryAfterSeconds),
    });
  }

  const input = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const problem = validateRequestInput(input);
  if (problem) return reject(input, problem);

  // The form itself only ever sends one destination; a longer array means a
  // direct POST, not a visitor using the picker.
  if ((input!.destinations as unknown[]).length > MAX_PUBLIC_DESTINATIONS) {
    return reject(input, `Please pick up to ${MAX_PUBLIC_DESTINATIONS} destinations.`);
  }

  // Only codes the form offers. Anything else and SerpApi would quote in a
  // currency we never meant to support, into a median history nobody reads.
  if (input!.currency !== undefined && !isSupportedCurrency(String(input!.currency))) {
    return reject(input, "That currency is not one we can watch.");
  }

  // Said in days, which is what the visitor chose. Never in checks or sweeps.
  if (windowTooWide(String(input!.departStart), String(input!.departEnd))) {
    return reject(input, `Please pick a departure window of up to ${MAX_PUBLIC_WINDOW_DAYS} days.`);
  }

  const email = String(input!.email).trim().toLowerCase();
  const existing = await env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM watches WHERE lower(trim(recipient_email)) = ?) +
       (SELECT COUNT(*) FROM requests WHERE lower(trim(email)) = ? AND status = 'pending') AS n`
  )
    .bind(email, email)
    .first<{ n: number }>();
  if ((existing?.n ?? 0) >= MAX_WATCHES_PER_EMAIL) {
    return reject(input, `This email already has ${MAX_WATCHES_PER_EMAIL} watches. Edit or remove one first.`);
  }

  const cost = callsPerSweepFor({
    id: "quote",
    origin: String(input!.origin).toUpperCase(),
    cities: (input!.destinations as string[]).map((code) => ({ code: code.toUpperCase(), nearby: false })),
    departStart: String(input!.departStart),
    departEnd: String(input!.departEnd),
    returnStart: String(input!.returnStart),
    returnEnd: String(input!.returnEnd),
    maxPriceCad: Number(input!.maxPriceCad),
    currency: toCurrency(input!.currency),
    requireSaturdayArrival: false,
    medianThresholdPct: null,
    poolType: null,
    reportEverySearch: false,
    tripType: input!.tripType === "one_way" ? "one_way" : "return",
    tripLengthMin: input!.tripLengthMin == null ? null : Number(input!.tripLengthMin),
    tripLengthMax: input!.tripLengthMax == null ? null : Number(input!.tripLengthMax),
  });

  // The form's own controls cannot produce this, so reaching it means someone
  // posted directly. No point explaining our budget to them.
  if (cost > MAX_REQUEST_CALLS_PER_SWEEP) {
    return reject(input, "Please choose a shorter date range or a tighter trip length.", 400, cost);
  }

  // Counted only once the submission is real, so a typo in an email does not
  // spend someone's allowance.
  await recordAttempt(env, key);
  await recordSubmissionMetric(env, "accepted", shapeOf(input), null, cost);
  const id = await createRequest(env, input as never);
  const variant = variantFromCookie(request);
  if (variant) await recordAb(env, variant, "signup");
  return json({ id });
}
