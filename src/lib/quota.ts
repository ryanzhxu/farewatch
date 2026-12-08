import type { Env } from "../env";
import { CALLS_PER_ACCOUNT_PER_DAY } from "../config";
import { searchSerpApi, SerpApiQuotaExhaustedError } from "../providers/serpapi";
import type { SearchParams, SerpApiSearchResult } from "../types";

interface Account {
  name: string;
  key: string;
}

export interface SerpApiReservation {
  name: string;
  key: string;
}

/**
 * Exported so a test can check it against SERPAPI_ACCOUNT_COUNT. Those two
 * have to agree: a key listed here but not counted is quota that is never
 * spent, and a count higher than this list reserves calls against an account
 * that does not exist.
 *
 * The names are the keys of call_budget_accounts, so they must stay stable --
 * renaming one would silently reset that account's usage for the day.
 */
export function serpApiAccounts(env: Env): Account[] {
  return [
    { name: "a", key: env.SERPAPI_KEY },
    { name: "b", key: env.SERPAPI_KEY_2 },
    { name: "c", key: env.SERPAPI_KEY_3 },
    { name: "d", key: env.SERPAPI_KEY_4 },
    { name: "e", key: env.SERPAPI_KEY_5 },
    { name: "f", key: env.SERPAPI_KEY_6 },
  ];
}

// Least-used account first. Trying them in fixed declaration order instead
// drains them unevenly -- on a day that doesn't spend the full budget the
// first account absorbs every call and the last never runs -- which burns one
// account's 250-search monthly allowance weeks before the others' (observed
// 2026-11-23: 250/54/42 across the three accounts). Ties keep declaration
// order so the rotation stays deterministic.
export function accountsByLeastUsed<T extends { name: string }>(list: T[], usage: Record<string, number>): T[] {
  return list.map((a, i) => ({ a, i })).sort((x, y) => (usage[x.a.name] ?? 0) - (usage[y.a.name] ?? 0) || x.i - y.i).map(({ a }) => a);
}

// Reserves one call against whichever account has spent the least today.
// Skips any account already marked exhausted (see markAccountExhausted) even
// if its local daily counter hasn't hit CALLS_PER_ACCOUNT_PER_DAY yet.
// Returns that account's reservation, or null once every account is exhausted
// or spent for the day.
export async function reserveSerpApiCall(env: Env): Promise<SerpApiReservation | null> {
  const day = new Date().toISOString().slice(0, 10);

  const { results } = await env.DB.prepare(`SELECT account, calls_used FROM call_budget_accounts WHERE day = ?`)
    .bind(day)
    .all<{ account: string; calls_used: number }>();
  const usage = Object.fromEntries(results.map((r) => [r.account, r.calls_used]));

  for (const { name, key } of accountsByLeastUsed(serpApiAccounts(env), usage)) {
    const exhausted = await env.DB.prepare(`SELECT 1 FROM account_exhausted WHERE day = ? AND account = ?`)
      .bind(day, name)
      .first();
    if (exhausted) continue;

    await env.DB.prepare(`INSERT OR IGNORE INTO call_budget_accounts (day, account, calls_used) VALUES (?, ?, 0)`)
      .bind(day, name)
      .run();

    const result = await env.DB.prepare(
      `UPDATE call_budget_accounts SET calls_used = calls_used + 1 WHERE day = ? AND account = ? AND calls_used < ?`
    )
      .bind(day, name, CALLS_PER_ACCOUNT_PER_DAY)
      .run();

    if (result.meta.changes > 0) return { name, key };
  }

  return null;
}

// Marks an account as out of real SerpApi quota for the rest of today, so
// reserveSerpApiCall stops routing to it. Scoped to "today" (not sticky past
// midnight) since a mid-cycle-exhausted account should get a fresh probe each
// day rather than staying blacklisted until someone remembers to clear it.
export async function markAccountExhausted(env: Env, account: string): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  await env.DB.prepare(`INSERT OR IGNORE INTO account_exhausted (day, account) VALUES (?, ?)`).bind(day, account).run();
}

// Same least-used-account fallback as searchWithRetry, but for a call whose
// response isn't a SerpApiSearchResult (the calendar engine returns a price
// series). Deliberately a separate function rather than a generalization of
// searchWithRetry: that one is on the live sweep path and has no tests of its
// own, so refactoring it to add an opt-in feature would put today's working
// behaviour at risk for no benefit. `onEmpty` supplies the "gave up" value
// since there's no universal empty for T.
export async function callWithAccountFallback<T>(
  env: Env,
  reservation: SerpApiReservation,
  logLabel: string,
  call: (apiKey: string) => Promise<T>,
  onEmpty: () => T
): Promise<T> {
  let current = reservation;
  for (;;) {
    try {
      return await call(current.key);
    } catch (err) {
      if (err instanceof SerpApiQuotaExhaustedError) {
        console.error(`account ${current.name} out of searches, falling through: ${err.message}`);
        await markAccountExhausted(env, current.name);
        const next = await reserveSerpApiCall(env);
        if (!next) return onEmpty();
        current = next;
        continue;
      }
      console.error(`${logLabel} call failed`, err);
      return onEmpty();
    }
  }
}

// Performs one SerpApi search using `reservation`, falling through to the next
// available account (and marking the current one exhausted) if SerpApi
// reports it's actually out of searches -- so a single dead account doesn't
// waste the whole call the way a plain try/catch would. `search` defaults to
// a plain outbound search; pass a different one (e.g. a departureToken-bound
// closure around searchSerpApiReturnLeg) to reuse this same fallback logic
// for a return-leg follow-up call.
export async function searchWithRetry(
  env: Env,
  params: SearchParams,
  reservation: SerpApiReservation,
  logLabel: string,
  search: (params: SearchParams, apiKey: string) => Promise<SerpApiSearchResult> = searchSerpApi
): Promise<SerpApiSearchResult> {
  let current = reservation;
  for (;;) {
    try {
      return await search(params, current.key);
    } catch (err) {
      if (err instanceof SerpApiQuotaExhaustedError) {
        console.error(`account ${current.name} out of searches, falling through: ${err.message}`);
        await markAccountExhausted(env, current.name);
        const next = await reserveSerpApiCall(env);
        if (!next) return { offers: [] };
        current = next;
        continue;
      }
      console.error(`${logLabel} search failed`, err);
      return { offers: [] };
    }
  }
}
