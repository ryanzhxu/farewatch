import { describe, it, expect } from "vitest";
import { handleAdminApi } from "./api";
import type { Env } from "../env";

// The airport lookup touches neither D1 nor SerpApi, so it needs no fake env.
const env = {} as Env;
const get = (url: string) => new Request(url, { method: "GET" });

describe("GET /admin/api/airports", () => {
  it("returns ranked matches for a city name", async () => {
    const res = await handleAdminApi(get("https://x/admin/api/airports?q=vancouv"), env, "/admin/api/airports");
    expect(res).not.toBeNull();
    expect(res!.status).toBe(200);
    const body = (await res!.json()) as { airports: { iata: string; city: string }[] };
    expect(body.airports[0].iata).toBe("YVR");
    expect(body.airports[0].city).toBe("Vancouver");
  });

  it("returns an empty list for a blank query instead of the whole dataset", async () => {
    const res = await handleAdminApi(get("https://x/admin/api/airports?q="), env, "/admin/api/airports");
    const body = (await res!.json()) as { airports: unknown[] };
    expect(body.airports).toEqual([]);
  });

  it("caps how many results it will return", async () => {
    // Protects the response size: "a" matches hundreds of rows.
    const res = await handleAdminApi(get("https://x/admin/api/airports?q=a&limit=99"), env, "/admin/api/airports");
    const body = (await res!.json()) as { airports: unknown[] };
    expect(body.airports.length).toBeLessThanOrEqual(10);
  });

  it("ignores a non-GET method on the same path", async () => {
    const res = await handleAdminApi(
      new Request("https://x/admin/api/airports?q=yvr", { method: "POST" }),
      env,
      "/admin/api/airports"
    );
    expect(res).toBeNull();
  });
});
