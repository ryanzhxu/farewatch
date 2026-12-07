/**
 * Signed admin session tokens.
 *
 * Replaces HTTP Basic auth, which has no concept of logging out, re-sends the
 * password on every request, and -- the reason this exists -- can only be
 * presented through the browser's own dialog. That dialog cannot show the
 * lockout message the throttle already produces, so a protection that works
 * is invisible to the person it protects.
 *
 * The token is `<expiry-unix-seconds>.<hmac>`. There is no session store: the
 * signature IS the proof, so nothing has to be written on login and a stolen
 * cookie cannot be made to outlive its expiry.
 *
 * ADMIN_PASSWORD is the signing key on purpose. Changing the password then
 * invalidates every live session, which is the behaviour anyone expects after
 * changing a password, and it avoids asking for a second secret that would be
 * one more thing to lose.
 */
export const SESSION_TTL_SECONDS = 7 * 86_400;

const encoder = new TextEncoder();

async function sign(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function issueSession(secret: string, expiresAt?: number): Promise<string> {
  const exp = expiresAt ?? Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  return `${exp}.${await sign(String(exp), secret)}`;
}

export async function verifySession(token: string, secret: string): Promise<boolean> {
  if (!token || !secret) return false;

  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [expRaw, given] = parts;

  const exp = Number(expRaw);
  if (!Number.isSafeInteger(exp) || exp <= Math.floor(Date.now() / 1000)) return false;

  // Recomputed from the expiry the caller sent, so a forged expiry produces a
  // different MAC and fails here rather than being trusted.
  const expected = await sign(expRaw, secret);
  if (given.length !== expected.length) return false;

  // Constant time, for the same reason the password comparison is.
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export const SESSION_COOKIE = "fw_admin";

/**
 * HttpOnly so page scripts cannot read it, Secure so it never travels in
 * clear, SameSite=Lax so an ordinary link into the admin still works while a
 * cross-site form POST does not.
 */
export function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}`;
}

export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export function readSessionCookie(request: Request): string {
  const header = request.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) return rest.join("=");
  }
  return "";
}
