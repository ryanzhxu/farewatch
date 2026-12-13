import type { Env } from "../env";

/**
 * What one submission to the public form looked like, stripped of anything
 * that identifies the person who sent it. This is the input to the
 * decisions in `src/public/submit.ts`, not a copy of the request itself --
 * if a field could not be read safely (a malformed body, a check that ran
 * before parsing got that far), it is recorded as null rather than guessed.
 */
export interface SubmissionShape {
  origin: string | null;
  destinationCount: number | null;
  tripType: string | null;
  windowDays: number | null;
  tripLengthMin: number | null;
  tripLengthMax: number | null;
  maxPriceCad: number | null;
  currency: string | null;
}

function windowDays(departStart: unknown, departEnd: unknown): number | null {
  const start = Date.parse(`${departStart}T00:00:00Z`);
  const end = Date.parse(`${departEnd}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return Math.floor((end - start) / 86_400_000) + 1;
}

/** Reads what it safely can out of a raw submission body. Never throws. */
export function shapeOf(input: Record<string, unknown> | null | undefined): SubmissionShape {
  const v = input ?? {};
  const destinations = Array.isArray(v.destinations) ? v.destinations : [];
  const maxPriceCad = Number(v.maxPriceCad);
  return {
    origin: typeof v.origin === "string" ? v.origin.toUpperCase() : null,
    destinationCount: destinations.length || null,
    tripType: v.tripType === "one_way" ? "one_way" : "return",
    windowDays: windowDays(v.departStart, v.departEnd),
    tripLengthMin: v.tripLengthMin == null ? null : Number(v.tripLengthMin),
    tripLengthMax: v.tripLengthMax == null ? null : Number(v.tripLengthMax),
    maxPriceCad: Number.isFinite(maxPriceCad) ? maxPriceCad : null,
    currency: typeof v.currency === "string" ? v.currency : null,
  };
}

/**
 * Logs one submission outcome for later analysis -- which limit turned
 * someone away, and how often, so MAX_GIVE_OR_TAKE and friends can be
 * tuned against real visitors instead of guesses.
 *
 * Best-effort on purpose: a visitor's search must never fail, or succeed
 * with the wrong status, because the metrics write had a bad day.
 */
export async function recordSubmissionMetric(
  env: Env,
  outcome: "accepted" | "rejected",
  shape: SubmissionShape,
  rejectReason: string | null,
  callsPerSweep: number | null
): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT INTO request_metrics
         (outcome, reject_reason, origin, destination_count, trip_type, window_days,
          trip_length_min, trip_length_max, calls_per_sweep, max_price_cad, currency, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        outcome,
        rejectReason,
        shape.origin,
        shape.destinationCount,
        shape.tripType,
        shape.windowDays,
        shape.tripLengthMin,
        shape.tripLengthMax,
        callsPerSweep,
        shape.maxPriceCad,
        shape.currency,
        new Date().toISOString()
      )
      .run();
  } catch (err: unknown) {
    console.error("request metric write failed", err);
  }
}
