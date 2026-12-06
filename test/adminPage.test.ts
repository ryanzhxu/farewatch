import { describe, it, expect } from "vitest";
import { renderAdminPage } from "../src/admin/page";
import { renderSubscribePage } from "../src/public/subscribePage";

// The admin page is one big template literal containing an inline <script>.
// Nothing type-checks that script: TypeScript sees a string, and every test in
// the suite passed while the rendered JS had a syntax error that killed the
// entire script and left the page blank. This parses what is actually served.
function scriptOf(html: string): string {
  const start = html.indexOf("<script>");
  const end = html.lastIndexOf("</script>");
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return html.slice(start + "<script>".length, end);
}

const inlineScript = () => scriptOf(renderAdminPage());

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

  // The subscribe page carries its own inline script and the same risk: a
  // SyntaxError there aborts the whole script, and the form silently stops
  // submitting while the page still looks fine.
  it("serves a subscribe page whose inline script parses", () => {
    expect(() => new Function(scriptOf(renderSubscribePage()))).not.toThrow();
  });

  it("actually wires the subscribe form to the queue", () => {
    const html = renderSubscribePage();
    expect(html).not.toContain('onsubmit="return false;"');
    expect(html).toContain("/admin/api/requests");
  });

  // Asserted on the source, not on behaviour, because there is no DOM here to
  // submit a form in. Without preventDefault the browser does a native GET
  // submit: the page reloads, the fetch never runs, and the request is
  // silently lost while the form appears to have worked.
  it("stops the browser's native form submit", () => {
    // Scoped to the SUBMIT handler specifically: the page has another
    // preventDefault in its autocomplete keydown, and a loose toContain()
    // passed on that one while the form's was deleted.
    const js = scriptOf(renderSubscribePage());
    const handler = js.slice(js.indexOf('addEventListener("submit"'));
    expect(handler.slice(0, 160)).toContain("e.preventDefault()");
  });
});
