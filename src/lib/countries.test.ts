import { describe, it, expect } from "vitest";
import { resolveCountryCities } from "./countries";

describe("resolveCountryCities", () => {
  it("resolves a known country to its city codes", () => {
    expect(resolveCountryCities("Japan")).toEqual(expect.arrayContaining(["NRT", "KIX"]));
  });
  it("is case-insensitive", () => {
    expect(resolveCountryCities("japan")).toEqual(resolveCountryCities("Japan"));
  });
  it("returns an empty array for an unknown country, never throws", () => {
    expect(resolveCountryCities("Nowhereland")).toEqual([]);
  });
});
