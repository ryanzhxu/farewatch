import { describe, it, expect } from "vitest";
import { renderAdminPage } from "../src/admin/page";
import { renderSubscribePage } from "../src/public/subscribePage";
import { renderPrivacyPage } from "../src/public/privacyPage";
import { renderLoginPage } from "../src/admin/loginPage";
import { renderEditGate } from "../src/public/editPage";
import { renderUnsubscribeDone } from "../src/public/unsubscribePage";

/**
 * Every custom property a page uses has to be one that page defines.
 *
 * An undefined var() is not an error anywhere -- the declaration is simply
 * dropped. On 2026-12-11 the admin page styled a dragged slider's thumb with
 * var(--warn), which it had never defined, so the background became invalid
 * and the thumb VANISHED the moment it was touched. Nothing logged, nothing
 * failed, and three other rules on the same page were quietly dead too.
 */
const PAGES: [string, string][] = [
  ["admin", renderAdminPage()],
  ["subscribe", renderSubscribePage()],
  ["privacy", renderPrivacyPage()],
  ["login", renderLoginPage()],
  ["edit gate", renderEditGate("0".repeat(32))],
  ["unsubscribe", renderUnsubscribeDone()],
];

function styles(html: string): string {
  let css = "";
  const re = /<style>([\s\S]*?)<\/style>/g;
  for (let m = re.exec(html); m; m = re.exec(html)) css += m[1];
  return css;
}

describe("CSS custom properties", () => {
  for (const [name, html] of PAGES) {
    it(`${name} defines every variable it uses`, () => {
      const css = styles(html);
      const defined = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
      const used = new Set([...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]));

      const missing = [...used].filter((v) => !defined.has(v));
      expect(missing, `${name} uses ${missing.join(", ")} without defining it`).toEqual([]);
    });
  }
});
