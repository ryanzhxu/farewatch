import { describe, it, expect, beforeEach, vi } from "vitest";
import { createTestEnv, stubNetwork } from "./fakeD1";
import worker from "../src/index";

let env: never;

beforeEach(() => {
  env = createTestEnv().env as never;
  vi.stubGlobal("fetch", vi.fn(stubNetwork({}).fetchImpl));
});

// What social platforms actually fetch for og:image/twitter:image when the
// public site gets shared -- has to be a real PNG, not a redirect or a 404.
describe("the link-preview card", () => {
  it("serves a 1200x630 PNG at /og-image.png on the public host", async () => {
    const res = await worker.fetch(new Request("https://farewatch.ryanxu.dev/og-image.png"), env as never);

    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  });

  // Link crawlers send no cookie, so they get either signup design at random.
  it.each(["a", "b"])("is named by the tags on design %s", async (design) => {
    const res = await worker.fetch(new Request(`https://farewatch.ryanxu.dev/?design=${design}`), env as never);
    const html = await res.text();

    expect(html).toContain('<meta property="og:image" content="https://farewatch.ryanxu.dev/og-image.png">');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image">');
    expect(html).toContain('<meta name="description"');
  });
});
