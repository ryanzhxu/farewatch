import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createTestEnv, stubNetwork } from "./fakeD1";
import worker from "../src/index";

const ADMIN = "https://admin.farewatch.ryanxu.dev";
const PUBLIC = "https://farewatch.ryanxu.dev";

let env: never;

beforeEach(() => {
  env = createTestEnv().env as never;
  vi.stubGlobal("fetch", vi.fn(stubNetwork({}).fetchImpl));
});
afterEach(() => vi.unstubAllGlobals());

const get = (host: string, path: string, headers: Record<string, string> = {}) =>
  worker.fetch(new Request(`${host}${path}`, { headers }), env as never);

/**
 * Installing the admin page to the home screen. iOS fetches the manifest and
 * icons as ordinary requests, and an unauthenticated 302 to the login page
 * makes the install silently fall back to a screenshot and the site's name.
 */
describe("the installable admin app", () => {
  it("serves a manifest without asking for a password", async () => {
    const res = await get(ADMIN, "/manifest.webmanifest");

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("manifest+json");
    expect(res.headers.get("Location")).toBeNull();
  });

  it("asks to be opened without browser chrome", async () => {
    const manifest = await (await get(ADMIN, "/manifest.webmanifest")).json() as {
      display: string; start_url: string; icons: { sizes: string }[]; name: string;
    };

    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("/");
    expect(manifest.name).toMatch(/farewatch/i);
    expect(manifest.icons.map((i) => i.sizes)).toContain("512x512");
  });

  it("serves the icons, also without a password", async () => {
    for (const path of ["/icon-180.png", "/icon-192.png", "/icon-512.png"]) {
      const res = await get(ADMIN, path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("Content-Type"), path).toBe("image/png");
      // A real PNG, not an HTML error page with the wrong header on it.
      const bytes = new Uint8Array(await res.arrayBuffer());
      expect(Array.from(bytes.slice(0, 4)), path).toEqual([0x89, 0x50, 0x4e, 0x47]);
    }
  });

  it("serves a service worker from the root, so its scope covers the app", async () => {
    const res = await get(ADMIN, "/sw.js");

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("javascript");
  });

  // Caching an admin page would show yesterday's queue to someone who thinks
  // they are looking at today's, and could keep a logged-out view alive.
  it("has a worker that caches nothing", async () => {
    const js = await (await get(ADMIN, "/sw.js")).text();
    expect(js).not.toMatch(/caches\.(open|match)/);
  });

  it("links the manifest and the Apple icon from the page itself", async () => {
    const html = await (await get(ADMIN, "/", {
      Authorization: `Basic ${btoa("admin:pw")}`,
    })).text();

    expect(html).toContain('rel="manifest"');
    expect(html).toContain('rel="apple-touch-icon"');
    expect(html).toContain('name="theme-color"');
    expect(html).toContain("navigator.serviceWorker");
  });

});

/**
 * Installing the public subscribe page to the home screen -- added once a
 * real public install had something to point at. Its own manifest and icons,
 * not the admin app's: the two must read as different apps, not one app
 * under two paths.
 */
describe("the installable public app", () => {
  it("serves its own manifest, no password involved (there is none out here)", async () => {
    const res = await get(PUBLIC, "/manifest.webmanifest");

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("manifest+json");
  });

  it("asks to be opened without browser chrome, under the public name", async () => {
    const manifest = await (await get(PUBLIC, "/manifest.webmanifest")).json() as {
      display: string; start_url: string; short_name: string; icons: { sizes: string }[];
    };

    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("/");
    expect(manifest.short_name).toBe("Farewatch");
    expect(manifest.icons.map((i) => i.sizes)).toContain("512x512");
  });

  it("serves its own icons, distinct bytes from the admin app's", async () => {
    for (const path of ["/icon-180.png", "/icon-192.png", "/icon-512.png"]) {
      const res = await get(PUBLIC, path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("Content-Type"), path).toBe("image/png");
      const bytes = new Uint8Array(await res.arrayBuffer());
      expect(Array.from(bytes.slice(0, 4)), path).toEqual([0x89, 0x50, 0x4e, 0x47]);
    }

    const [publicIcon, adminIcon] = await Promise.all([
      get(PUBLIC, "/icon-512.png").then((r) => r.arrayBuffer()),
      get(ADMIN, "/icon-512.png", { Authorization: `Basic ${btoa("admin:pw")}` }).then((r) => r.arrayBuffer()),
    ]);
    expect(new Uint8Array(publicIcon)).not.toEqual(new Uint8Array(adminIcon));
  });

  it("serves a service worker that caches nothing", async () => {
    const res = await get(PUBLIC, "/sw.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("javascript");
    expect(await res.text()).not.toMatch(/caches\.(open|match)/);
  });

  it("links the manifest and the Apple icon from the page itself, labelled distinctly from admin", async () => {
    const html = await (await get(PUBLIC, "/")).text();

    expect(html).toContain('rel="manifest"');
    expect(html).toContain('rel="apple-touch-icon"');
    expect(html).toContain('name="theme-color"');
    expect(html).toMatch(/apple-mobile-web-app-title" content="Farewatch"/);
    expect(html).toContain("navigator.serviceWorker");
  });
});
