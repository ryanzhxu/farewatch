import type { Env } from "../env";

/**
 * How many wrong guesses an address gets before it is shut out, and for how
 * long the count is remembered.
 *
 * Ten is generous for a human who mistypes and useless for a script: a
 * 24-character password has far too much entropy to brute force, but the
 * point is that the attempt budget should not be infinite once the endpoint
 * is public knowledge.
 */
export const MAX_FAILURES = 10;
const WINDOW_MINUTES = 15;

export const retryAfterSeconds = WINDOW_MINUTES * 60;

/**
 * The caller's address as Cloudflare reports it.
 *
 * CF-Connecting-IP is set by the edge and overwrites anything the client
 * sends, so it cannot be forged. X-Forwarded-For deliberately is NOT trusted
 * here -- a caller controls it, and keying the throttle off it would let an
 * attacker reset their own budget on every request.
 */
export function callerIp(request: Request): string {
  return request.headers.get("CF-Connecting-IP") ?? "unknown";
}

function windowStartCutoff(): string {
  return new Date(Date.now() - WINDOW_MINUTES * 60_000).toISOString();
}

/**
 * Counts an event against a key inside a rolling window.
 *
 * Shared by the login throttle and the public submission limit. The table is
 * named auth_attempts for historical reasons; the key carries the purpose,
 * so the two cannot collide.
 */
export async function recordAttempt(env: Env, key: string): Promise<void> {
  return recordAuthFailure(env, key);
}

export async function attemptsExceeded(env: Env, key: string, max: number): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT failures FROM auth_attempts WHERE ip = ? AND first_failure_at > ?`
  )
    .bind(key, windowStartCutoff())
    .first<{ failures: number }>();
  return (row?.failures ?? 0) >= max;
}

export async function recordAuthFailure(env: Env, ip: string): Promise<void> {
  const now = new Date().toISOString();
  // A failure older than the window starts a fresh count rather than adding
  // to a stale one: an honest typo last month must not combine with one today
  // to lock the owner out of their own admin page.
  await env.DB.prepare(
    `INSERT INTO auth_attempts (ip, failures, first_failure_at, last_failure_at)
     VALUES (?, 1, ?, ?)
     ON CONFLICT(ip) DO UPDATE SET
       failures = CASE WHEN auth_attempts.first_failure_at > ? THEN auth_attempts.failures + 1 ELSE 1 END,
       first_failure_at = CASE WHEN auth_attempts.first_failure_at > ? THEN auth_attempts.first_failure_at ELSE ? END,
       last_failure_at = ?`
  )
    .bind(ip, now, now, windowStartCutoff(), windowStartCutoff(), now, now)
    .run();
}

export async function isLockedOut(env: Env, ip: string): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT failures FROM auth_attempts WHERE ip = ? AND first_failure_at > ?`
  )
    .bind(ip, windowStartCutoff())
    .first<{ failures: number }>();

  return (row?.failures ?? 0) >= MAX_FAILURES;
}

/** Called on a successful login, so honest typos never accumulate. */
export async function clearAuthFailures(env: Env, ip: string): Promise<void> {
  await env.DB.prepare(`DELETE FROM auth_attempts WHERE ip = ?`).bind(ip).run();
}
