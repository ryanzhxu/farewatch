import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createTestEnv, stubNetwork, type TestDb } from "./fakeD1";
import worker from "../src/index";
import { renderSubscribePage } from "../src/public/subscribePage";
import { renderClassicSubscribePage } from "../src/public/subscribePageClassic";

const PUBLIC = "https://farewatch.ryanxu.dev";

let env: never;
let db: TestDb;

beforeEach(() => {
  const made = createTestEnv();
  env = made.env as never;
  db = made.db;
  vi.stubGlobal("fetch", vi.fn(stubNetwork({}).fetchImpl));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const get = (path: string, cookie?: string) =>
  worker.fetch(new Request(`${PUBLIC}${path}`, cookie ? { headers: { Cookie: cookie } } : {}), env);

const counts = () =>
  db.sqlite.prepare("SELECT variant, event, n FROM ab_counts ORDER BY variant, event").all()
    .map((r) => ({ ...(r as object) }));

const isB = (html: string) => html.includes('class="pass"');

const submit = (cookie?: string, email = "p@example.com") =>
  worker.fetch(new Request(`${PUBLIC}/api/requests`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "CF-Connecting-IP": "198.51.100.90", ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify({
      email, origin: "YVR", destinations: ["YYZ"],
      departStart: "2027-05-01", departEnd: "2027-05-08",
      returnStart: "2027-05-08", returnEnd: "2027-05-16",
      maxPriceCad: 900, tripLengthMin: 7, tripLengthMax: 7,
    }),
  }), env);

describe("the signup page split", () => {
  it.each([[0.1, "a", false], [0.9, "b", true]])(
    "assigns a new visitor by coin toss (%s gives %s), remembers it and counts one view",
    async (roll, variant, boarding) => {
      vi.spyOn(Math, "random").mockReturnValue(roll as number);
      const res = await get("/");

      expect(isB(await res.text())).toBe(boarding);
      const cookie = res.headers.get("Set-Cookie")!;
      expect(cookie).toContain(`fw_design=${variant}`);
      expect(cookie).toContain("Max-Age=604800");
      expect(cookie).toContain("Secure");
      expect(cookie).toContain("SameSite=Lax");
      expect(res.headers.get("Cache-Control")).toContain("no-store");
      expect(counts()).toEqual([{ variant, event: "view", n: 1 }]);
    },
  );

  it("keeps a returning visitor on their page without counting them again", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0.9);
    const res = await get("/", "other=1; fw_design=a");

    expect(isB(await res.text())).toBe(false);
    expect(res.headers.get("Set-Cookie")).toBeNull();
    expect(counts()).toEqual([]);
  });

  it("previews either page without a cookie or a count", async () => {
    for (const [q, boarding] of [["a", false], ["b", true]] as const) {
      const res = await get(`/?design=${q}`);
      expect(isB(await res.text())).toBe(boarding);
      expect(res.headers.get("Set-Cookie")).toBeNull();
    }
    expect(counts()).toEqual([]);
  });

  it("counts an accepted signup against the page that was shown", async () => {
    expect((await submit("fw_design=b")).status).toBe(200);
    expect(counts()).toEqual([{ variant: "b", event: "signup", n: 1 }]);
  });

  it("counts nothing for a refused signup, or one with no page cookie", async () => {
    expect((await submit("fw_design=b", "nope")).status).toBe(400);
    expect((await submit()).status).toBe(200);
    expect(counts()).toEqual([]);
  });

  // The deploy workflow does not run migrations, so this state is reachable.
  it("still serves the page and takes signups if the table is missing", async () => {
    db.sqlite.exec("DROP TABLE ab_counts");
    vi.spyOn(console, "error").mockImplementation(() => {});

    expect((await get("/")).status).toBe(200);
    expect((await submit("fw_design=b")).status).toBe(200);
  });

  it("tells visitors about the cookie on the privacy page", async () => {
    expect(await (await get("/privacy")).text()).toMatch(/cookie[^<]*for 7 days/i);
  });
});

describe("the boarding pass page", () => {
  const html = renderSubscribePage([
    { originCity: "Vancouver", destinationCity: "Toronto", priceLabel: "$385 CAD" },
    { originCity: "Narita", destinationCity: "Vancouver", priceLabel: "$392 CAD" },
    { originCity: "Hong Kong", destinationCity: "Manila", priceLabel: "$134 USD" },
    { originCity: "Jakarta", destinationCity: "Singapore", priceLabel: "$171 USD" },
  ]);
  const js = html.slice(html.indexOf("<script>") + 8, html.lastIndexOf("</script>"));

  it("shows three recent fares as one still line, not a marquee", () => {
    expect(html).toContain("Recently seen");
    expect(html).toContain("$134 USD");
    expect(html).not.toContain("$171 USD");
    expect(html).not.toContain("@keyframes ticker");
  });

  it("drops the recent line when there is nothing to show", () => {
    expect(renderSubscribePage([])).not.toContain("Recently seen");
  });

  it("forgets the picked airports when asked for another search", () => {
    const again = js.slice(js.indexOf('getElementById("again")'));
    expect(again.slice(0, again.indexOf("});"))).toContain("delete ");
  });

  it("uses the approved wording for waiting, sending and an over-long window", () => {
    expect(html).toContain("Pick both airports to continue.");
    expect(js).toContain("Sending…");
    expect(js).toContain(". The most we can watch in one go is ");
    expect(html).toContain("per person");
  });
});

describe("give or take", () => {
  // Both designs, so the A/B test compares layout and nothing else.
  it.each([["classic", renderClassicSubscribePage], ["boarding pass", renderSubscribePage]])(
    "starts at exact dates on the %s page",
    (_name, render) => {
      const select = render([]).match(/<select id="flex">.*?<\/select>/)![0];
      expect(select).toContain('<option value="0" selected>Exact dates</option>');
      expect(select.match(/selected/g)).toHaveLength(1);
    },
  );
});

describe("the barcode", () => {
  const widths = () => {
    const html = renderSubscribePage([]);
    const start = html.indexOf("function barcodeWidths");
    const body = html.slice(start, html.indexOf("\n}", start) + 2);
    return new Function(`${body}; return barcodeWidths;`)() as (text: string) => number[];
  };

  it("prints the same bars for the same trip and different bars for another", () => {
    const bars = widths();
    expect(bars("YVR NRT 900")).toEqual(bars("YVR NRT 900"));
    expect(bars("YVR NRT 900")).not.toEqual(bars("YVR HND 900"));
    expect(bars("YVR NRT 900")).not.toEqual(bars("YVR NRT 901"));
  });

  it("keeps 26 bars of 1 to 4 units", () => {
    const got = widths()("anything at all");
    expect(got).toHaveLength(26);
    expect(got.every((w) => Number.isInteger(w) && w >= 1 && w <= 4)).toBe(true);
  });
});

// Home-screen install and the digits-only nights field belong to the page, not
// to one design of it.
describe.each([["classic", renderClassicSubscribePage], ["boarding pass", renderSubscribePage]])(
  "the %s page as an installable app",
  (_name, render) => {
    const html = render([]);

    it("links the manifest and icon and registers the service worker", () => {
      expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest">');
      expect(html).toContain('<link rel="apple-touch-icon" href="/icon-180.png">');
      expect(html).toContain('name="apple-mobile-web-app-title" content="Farewatch"');
      expect(html).toContain("viewport-fit=cover");
      expect(html).toContain('serviceWorker.register("/sw.js")');
    });

    it("takes only digits for the number of nights", () => {
      expect(html).toMatch(/id="len"[^>]*inputmode="numeric"[^>]*pattern="\[0-9\]\*"/);
      expect(html).toContain('lenInput.value.replace(/[^0-9]/g, "")');
    });
  },
);

describe("the classic page's rolling fare tags", () => {
  const deal = { originCity: "Vancouver", destinationCity: "Tokyo", priceLabel: "C$800" };
  const page = (count: number) => renderClassicSubscribePage(Array(count).fill(deal));
  const html = page(1);

  // Time per loop grows with the number of fares, so the speed on screen does not.
  it("move at the same speed however many fares there are", () => {
    expect(page(24)).toContain('class="track" style="animation-duration: 60s"');
    expect(page(3)).toContain('class="track" style="animation-duration: 7.5s"');
  });

  it("slow to half speed on hover, keeping their position", () => {
    expect(html).toContain("const SLOW_RATE = 0.5;");
    expect(html).toContain("updatePlaybackRate(");
  });

  it("still never take a tap meant for the form", () => {
    expect(html).toContain("pointer-events: none; z-index: 0");
  });
});
