import type { Env } from "../env";

/**
 * The signup page A/B test: "a" is the classic page, "b" the boarding pass.
 *
 * A cookie keeps each browser on one design, and ab_counts keeps daily totals.
 * To end the test, render the winner unconditionally and delete the loser.
 */
export type Variant = "a" | "b";

const COOKIE = "fw_design";
const MAX_AGE_SECONDS = 90 * 24 * 60 * 60;

const isVariant = (v: unknown): v is Variant => v === "a" || v === "b";

export function variantFromCookie(request: Request): Variant | null {
  const found = (request.headers.get("Cookie") ?? "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]*)`))?.[1];
  return isVariant(found) ? found : null;
}

export const variantCookie = (variant: Variant) =>
  `${COOKIE}=${variant}; Path=/; Max-Age=${MAX_AGE_SECONDS}; HttpOnly; Secure; SameSite=Lax`;

/**
 * Which page to show. `isNew` means this browser was just assigned, so it
 * needs the cookie and counts as one view. `?design=` previews either page and
 * is neither remembered nor counted.
 */
export function chooseVariant(request: Request): { variant: Variant; isNew: boolean } {
  const preview = new URL(request.url).searchParams.get("design");
  if (isVariant(preview)) return { variant: preview, isNew: false };
  const kept = variantFromCookie(request);
  if (kept) return { variant: kept, isNew: false };
  return { variant: Math.random() < 0.5 ? "a" : "b", isNew: true };
}

/** Best-effort: a failed count must never break the page or a signup. */
export async function recordAb(env: Env, variant: Variant, event: "view" | "signup"): Promise<void> {
  try {
    await env.DB.prepare(
      `INSERT INTO ab_counts (day, variant, event, n) VALUES (?, ?, ?, 1)
       ON CONFLICT (day, variant, event) DO UPDATE SET n = n + 1`
    )
      .bind(new Date().toISOString().slice(0, 10), variant, event)
      .run();
  } catch (err: unknown) {
    console.error("ab count write failed", err);
  }
}
