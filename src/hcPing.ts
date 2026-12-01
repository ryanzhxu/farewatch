import type { Env } from "./env";

/**
 * Report a scheduled run to healthchecks.io.
 *
 * Why a Worker needs this at all: the mac-mini watchdog reads ~/.jobstate/,
 * which exists only on the mini. It cannot see a Cloudflare Worker, so until
 * now a cron that silently stopped firing produced no signal anywhere — the
 * fare sweep could have been dead for a month and the only symptom would have
 * been an absence of emails, which is indistinguishable from "no cheap fares".
 *
 * `start` before the work and the exit code after it, so a tick that hangs
 * (started, never finished) is distinguishable from one that never fired.
 *
 * Never throws. A monitoring outage, a missing secret, or healthchecks.io
 * being down must not take the fare sweep with it.
 */
const SLUG = "cheap-flights-tracker";
const PING_TIMEOUT_MS = 10_000;
const MAX_BODY = 10_000;

export async function hcPing(
  env: Env,
  event: "start" | "0" | "1",
  body?: string,
): Promise<void> {
  const key = env.HC_PING_KEY;
  // Optional by design: a deploy that has not had the secret set yet still
  // runs, it just reports nothing. Better than refusing to sweep fares.
  if (!key) return;
  try {
    await fetch(`https://hc-ping.com/${key}/${SLUG}/${event}`, {
      method: body ? "POST" : "GET",
      // Stored by healthchecks.io and shown as "Last Ping Body" in the alert,
      // so a failing tick arrives with its own error attached.
      body: body ? body.slice(0, MAX_BODY) : undefined,
      signal: AbortSignal.timeout(PING_TIMEOUT_MS),
    });
  } catch {
    // Deliberately swallowed. See the contract above.
  }
}
