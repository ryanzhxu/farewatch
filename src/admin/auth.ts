/**
 * Compares two secrets without leaking, through timing, how much of a guess
 * was right.
 *
 * A plain `===` short-circuits at the first differing character, so a wrong
 * guess sharing a longer prefix takes measurably longer to reject. Over the
 * internet, through Cloudflare, that signal is buried in jitter and is not a
 * practical attack -- but it costs nothing to remove, and it is the kind of
 * thing that reads badly in a public repository.
 *
 * Both sides are hashed first and the digests compared byte by byte. Hashing
 * also fixes the length leak: comparing raw strings has to check length
 * first, which tells an attacker how long the real secret is. Digests are
 * always 32 bytes.
 */
async function digest(value: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
}

export async function secretsMatch(given: string, expected: string): Promise<boolean> {
  // An unset secret must never match, or a misconfigured Worker would be wide
  // open rather than closed.
  if (!given || !expected) return false;

  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function checkBasicAuth(authHeader: string | null, expectedPassword: string): Promise<boolean> {
  if (!authHeader?.startsWith("Basic ")) return false;
  try {
    const decoded = atob(authHeader.slice("Basic ".length));
    const colonIndex = decoded.indexOf(":");
    if (colonIndex === -1) return false;
    return await secretsMatch(decoded.slice(colonIndex + 1), expectedPassword);
  } catch {
    return false;
  }
}
