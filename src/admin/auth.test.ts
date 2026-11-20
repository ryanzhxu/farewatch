import { describe, it, expect } from "vitest";
import { checkBasicAuth } from "./auth";

describe("checkBasicAuth", () => {
  it("accepts the correct password with any username", () => {
    const header = "Basic " + btoa("anyone:correct-horse");
    expect(checkBasicAuth(header, "correct-horse")).toBe(true);
  });
  it("rejects a wrong password", () => {
    expect(checkBasicAuth("Basic " + btoa("admin:wrong"), "correct-horse")).toBe(false);
  });
  it("rejects a missing header without throwing", () => {
    expect(checkBasicAuth(null, "correct-horse")).toBe(false);
  });
  it("rejects a malformed header without throwing", () => {
    expect(checkBasicAuth("Basic not-valid-base64!!", "correct-horse")).toBe(false);
  });
});
