import type { Env } from "../env";
import { MEDIAN_WINDOW_DAYS } from "../lib/db";

/**
 * How long price history is kept.
 *
 * Must stay comfortably clear of MEDIAN_WINDOW_DAYS: getRollingMedian reads
 * the last 180 days, and pruning inside that window would quietly change what
 * "the usual price" means for every watch with a median threshold. A year
 * gives that headroom and leaves room to look at the same season last year.
 */
export const PRICE_CHECK_RETENTION_DAYS = 365;

/** Alert dedupe keys. Only useful while the fare they describe is current. */
export const ALERT_RETENTION_DAYS = 365;

/**
 * Failed-login rows. The lockout window is 15 minutes, so anything older is
 * dead weight -- kept a week purely so a burst is still visible if someone
 * asks what happened.
 */
export const AUTH_ATTEMPT_RETENTION_DAYS = 7;

/** Per-day counters: budget, cursors, progress. Only today's matters. */
export const DAILY_COUNTER_RETENTION_DAYS = 90;

export interface PruneResult {
  priceChecks: number;
  alerts: number;
  authAttempts: number;
  dailyCounters: number;
}

const cutoff = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const dayCutoff = (days: number) => cutoff(days).slice(0, 10);

/**
 * Bounds every table that grows forever.
 *
 * price_checks is the only one growing fast -- roughly 150 rows a day, so
 * ~55,000 a year. The rest are small but unbounded, which is the same problem
 * on a longer timescale.
 *
 * Deliberately never touches watches, clients or requests: those are records
 * of people and their asks, and deleting them is an erasure decision, not a
 * housekeeping one.
 */
/**
 * Switches off watches whose last departure date has gone by.
 *
 * Such a watch can only ever search for flights nobody can take, and it is
 * not free: it spends real SerpApi calls on them every sweep, and the share
 * of the day it holds comes out of watches that still mean something.
 *
 * Deactivated, never deleted. The row is a record of something somebody
 * asked for, and moving its dates forward is the natural way to start it
 * again. Already-paused watches are untouched -- the WHERE clause only sees
 * active ones, so this can never wake something switched off by hand.
 *
 * Returns how many it stopped, so a suddenly quiet inbox has an explanation
 * in the logs.
 */
export async function expirePastWatches(env: Env): Promise<number> {
  const today = new Date().toISOString().slice(0, 10);
  const result = await env.DB.prepare(
    `UPDATE watches SET active = 0, updated_at = ? WHERE active = 1 AND depart_end < ?`
  )
    .bind(new Date().toISOString(), today)
    .run();
  return result.meta.changes ?? 0;
}

export async function pruneOldData(env: Env): Promise<PruneResult> {
  const [prices, alerts, auth, budget] = await env.DB.batch([
    env.DB.prepare(`DELETE FROM price_checks WHERE checked_at < ?`).bind(cutoff(PRICE_CHECK_RETENTION_DAYS)),
    env.DB.prepare(`DELETE FROM alerts_sent WHERE sent_at < ?`).bind(cutoff(ALERT_RETENTION_DAYS)),
    env.DB.prepare(`DELETE FROM auth_attempts WHERE last_failure_at < ?`).bind(cutoff(AUTH_ATTEMPT_RETENTION_DAYS)),
    env.DB.prepare(`DELETE FROM call_budget WHERE day < ?`).bind(dayCutoff(DAILY_COUNTER_RETENTION_DAYS)),
  ]);

  return {
    priceChecks: prices.meta.changes ?? 0,
    alerts: alerts.meta.changes ?? 0,
    authAttempts: auth.meta.changes ?? 0,
    dailyCounters: budget.meta.changes ?? 0,
  };
}
