import type { Env } from "../env";

export async function tryReserveCall(env: Env): Promise<boolean> {
  const day = new Date().toISOString().slice(0, 10);

  await env.DB.prepare(`INSERT OR IGNORE INTO call_budget (day, calls_used) VALUES (?, 0)`)
    .bind(day)
    .run();

  const result = await env.DB.prepare(
    `UPDATE call_budget SET calls_used = calls_used + 1 WHERE day = ? AND calls_used < 7`
  )
    .bind(day)
    .run();

  return result.meta.changes > 0;
}
