import { describe, it, expect } from "vitest";
import { renderAdminPage } from "../src/admin/page";

// The admin page is one big template literal containing an inline <script>.
// Nothing type-checks that script: TypeScript sees a string, and every test in
// the suite passed while the rendered JS had a syntax error that killed the
// entire script and left the page blank. This parses what is actually served.
function inlineScript(): string {
  const html = renderAdminPage();
  const start = html.indexOf("<script>");
  const end = html.lastIndexOf("</script>");
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return html.slice(start + "<script>".length, end);
}

describe("admin page", () => {
  it("serves an inline script that actually parses", () => {
    // new Function parses without executing -- a SyntaxError here is exactly
    // the browser failure that blanked the page.
    expect(() => new Function(inlineScript())).not.toThrow();
  });

  it("does not emit collapsed quotes in generated markup", () => {
    // The specific failure: escaping collapsed and produced decide('' + id + '').
    expect(inlineScript()).not.toMatch(/\(''\s*\+/);
  });

  it("still renders the watch cards container the script fills", () => {
    const html = renderAdminPage();
    expect(html).toContain('id="cards"');
    expect(html).toContain('id="queueRows"');
  });
});
