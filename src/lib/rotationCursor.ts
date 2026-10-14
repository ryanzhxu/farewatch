import type { Env } from "../env";

export function indexForPosition(position: number, poolSize: number): number {
  if (poolSize <= 0) throw new Error(`poolSize must be positive, got ${poolSize}`);
  return position % poolSize;
}

export async function consumeCursor(env: Env, jobType: string, poolSize: number): Promise<number> {
  await env.DB.prepare(`INSERT OR IGNORE INTO rotation_cursor (job_type, position) VALUES (?, 0)`)
    .bind(jobType)
    .run();

  const row = await env.DB.prepare(`SELECT position FROM rotation_cursor WHERE job_type = ?`)
    .bind(jobType)
    .first<{ position: number }>();
  const position = row?.position ?? 0;
  const index = indexForPosition(position, poolSize);

  await env.DB.prepare(`UPDATE rotation_cursor SET position = position + 1 WHERE job_type = ?`)
    .bind(jobType)
    .run();

  return index;
}
