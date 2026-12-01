import { describe, it, expect, vi, afterEach } from "vitest";
import { hcPing } from "../src/hcPing";
import type { Env } from "../src/env";

const env = (key?: string) => ({ HC_PING_KEY: key }) as unknown as Env;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("hcPing", () => {
  it("pings the slug-scoped url for the given event", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("OK"));
    vi.stubGlobal("fetch", fetchMock);

    await hcPing(env("testkey"), "start");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url] = fetchMock.mock.calls[0];
    expect(url).toBe("https://hc-ping.com/testkey/cheap-flights-tracker/start");
  });

  it("POSTs the body when one is given, so a failure carries its reason", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("OK"));
    vi.stubGlobal("fetch", fetchMock);

    await hcPing(env("testkey"), "1", "SerpAPI quota exceeded");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://hc-ping.com/testkey/cheap-flights-tracker/1");
    expect(init.method).toBe("POST");
    expect(init.body).toBe("SerpAPI quota exceeded");
  });

  it("truncates an oversized body rather than refusing to report", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("OK"));
    vi.stubGlobal("fetch", fetchMock);

    await hcPing(env("testkey"), "1", "x".repeat(50_000));

    expect(fetchMock.mock.calls[0][1].body).toHaveLength(10_000);
  });

  it("does nothing when the secret is unset, instead of throwing", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(hcPing(env(undefined), "start")).resolves.toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("swallows a network failure", async () => {
    // The contract that matters most: healthchecks.io being unreachable must
    // never propagate out of here, or a monitoring outage takes the fare
    // sweep down with it.
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNREFUSED")));

    await expect(hcPing(env("testkey"), "0")).resolves.toBeUndefined();
  });
});
