import { describe, it, expect, beforeEach } from "vitest";
import { createTestEnv, type TestDb } from "./fakeD1";
import { recordRouteResult, deadRoutes, DEAD_ROUTE_EMPTIES } from "../src/lib/routeHealth";

// A search that returns nothing used to record nothing, so a route with no
// service between the two airports was re-searched every tick forever at one
// SerpApi call a time.
let env: never;
let db: TestDb;

beforeEach(() => {
  const made = createTestEnv();
  env = made.env as never;
  db = made.db;
});

const empties = async (n: number, o = "YVR", d = "XYZ") => {
  for (let i = 0; i < n; i++) await recordRouteResult(env, o, d, false);
};

describe("routeHealth", () => {
  it("does not condemn a route on a single empty search", async () => {
    await empties(1);
    expect(await deadRoutes(env)).toEqual(new Set());
  });

  it("condemns a route after a run of empty searches", async () => {
    await empties(DEAD_ROUTE_EMPTIES);
    expect(await deadRoutes(env)).toEqual(new Set(["YVR-XYZ"]));
  });

  // A sold-out date pair must not condemn a route that genuinely has service.
  it("forgets the streak as soon as anything comes back", async () => {
    await empties(DEAD_ROUTE_EMPTIES - 1);
    await recordRouteResult(env, "YVR", "XYZ", true);
    await empties(DEAD_ROUTE_EMPTIES - 1);

    expect(await deadRoutes(env)).toEqual(new Set());
  });

  it("revives a condemned route the moment a flight appears", async () => {
    await empties(DEAD_ROUTE_EMPTIES);
    await recordRouteResult(env, "YVR", "XYZ", true);

    expect(await deadRoutes(env)).toEqual(new Set());
  });

  it("keeps routes separate", async () => {
    await empties(DEAD_ROUTE_EMPTIES, "YVR", "AAA");
    await empties(1, "YVR", "BBB");

    expect(await deadRoutes(env)).toEqual(new Set(["YVR-AAA"]));
  });

  // Without this a seasonal route, or one restored after an airline change,
  // would stay dead until a human noticed.
  it("retries a dead route once the cooling period has passed", async () => {
    await empties(DEAD_ROUTE_EMPTIES);
    db.sqlite
      .prepare("UPDATE route_health SET last_empty_at = ? WHERE origin='YVR' AND destination='XYZ'")
      .run("2020-01-01T00:00:00.000Z");

    expect(await deadRoutes(env)).toEqual(new Set());
  });
});
