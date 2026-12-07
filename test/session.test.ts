import { describe, it, expect } from "vitest";
import { issueSession, verifySession, SESSION_TTL_SECONDS } from "../src/admin/session";

const SECRET = "a-long-admin-password";

describe("admin session tokens", () => {
  it("accepts a token it just issued", async () => {
    expect(await verifySession(await issueSession(SECRET), SECRET)).toBe(true);
  });

  it("rejects a token signed with a different secret", async () => {
    // Rotating the admin password must invalidate every live session.
    expect(await verifySession(await issueSession(SECRET), "a-different-password")).toBe(false);
  });

  it("rejects a tampered expiry", async () => {
    const token = await issueSession(SECRET);
    const [, sig] = token.split(".");
    const forged = `${Math.floor(Date.now() / 1000) + 10 * 365 * 86400}.${sig}`;

    expect(await verifySession(forged, SECRET)).toBe(false);
  });

  it("rejects an expired token", async () => {
    const past = Math.floor(Date.now() / 1000) - 60;
    // Issued honestly, but for a moment that has passed.
    const token = await issueSession(SECRET, past);
    expect(await verifySession(token, SECRET)).toBe(false);
  });

  it("rejects junk without throwing", async () => {
    for (const junk of ["", ".", "abc", "abc.def", "1.2.3"]) {
      expect(await verifySession(junk, SECRET)).toBe(false);
    }
  });

  it("expires within a sensible window", () => {
    expect(SESSION_TTL_SECONDS).toBeGreaterThan(3600);
    expect(SESSION_TTL_SECONDS).toBeLessThanOrEqual(30 * 86400);
  });
});
