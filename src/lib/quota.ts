import type { Env } from "../env";
import { CALLS_PER_ACCOUNT_PER_DAY } from "../config";

interface Account {
  name: string;
  key: string;
}

function accounts(env: Env): Account[] {
  return [
    { name: "a", key: env.SERPAPI_KEY },
    { name: "b", key: env.SERPAPI_KEY_2 },
    { name: "c", key: env.SERPAPI_KEY_3 },
  ];
}

// Tries each SerpApi account in order, reserving one call against whichever
// account still has budget left today. Returns that account's API key, or
// null once every account's daily cap is spent.
export async function reserveSerpApiCall(env: Env): Promise<string | null> {
  const day = new Date().toISOString().slice(0, 10);

  for (const { name, key } of accounts(env)) {
    await env.DB.prepare(`INSERT OR IGNORE INTO call_budget_accounts (day, account, calls_used) VALUES (?, ?, 0)`)
      .bind(day, name)
      .run();

    const result = await env.DB.prepare(
      `UPDATE call_budget_accounts SET calls_used = calls_used + 1 WHERE day = ? AND account = ? AND calls_used < ?`
    )
      .bind(day, name, CALLS_PER_ACCOUNT_PER_DAY)
      .run();

    if (result.meta.changes > 0) return key;
  }

  return null;
}
