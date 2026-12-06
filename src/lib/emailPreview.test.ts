import { describe, it, expect } from "vitest";
import { PREVIEW_EMAILS } from "./emailPreview";
import { renderAlertEmail } from "./email";

// The preview endpoint used to send ONE fabricated deal that always carried a
// "38% OFF USUAL" badge that production almost never produced. The badge was
// removed outright on 2026-12-06; this set now exists to cover the five
// shapes the runner can actually send.
describe("PREVIEW_EMAILS", () => {
  const render = () => PREVIEW_EMAILS.map((p) => ({ ...p, ...renderAlertEmail(p.fields) }));

  it("covers every shape production can send", () => {
    expect(PREVIEW_EMAILS.map((p) => p.label)).toEqual([
      "deal, median known",
      "deal, no median configured",
      "status check, price found",
      "status check, no flights",
      "screening report, nothing near the cap",
    ]);
  });

  // With the badge gone, what still separates the two deal previews is the
  // PROSE: a watch with a median can say what the route usually costs, one
  // without it cannot. That difference is the reason both are still sent.
  it("includes a deal that names the usual price and one that cannot", () => {
    const deals = render().filter((r) => r.label.startsWith("deal"));
    expect(deals).toHaveLength(2);
    expect(deals.some((r) => r.html.includes("the usual ~$689"))).toBe(true);
    expect(deals.some((r) => r.html.includes("anything this route normally runs"))).toBe(true);
  });

  it("produces each of the three subject forms", () => {
    const subjects = render().map((r) => r.subject);
    expect(subjects.filter((s) => s.startsWith("Checked: "))).toHaveLength(2);
    expect(subjects.filter((s) => s.startsWith("No flights: "))).toHaveLength(1);
    expect(subjects.filter((s) => s.startsWith("$"))).toHaveLength(2);
  });

  // Gmail threads by subject, so two previews sharing one subject collapse
  // into a single inbox entry. The badge/no-badge pair then becomes invisible,
  // which defeats the reason for sending both.
  it("gives every preview a distinct subject so none collapse into one thread", () => {
    const subjects = render().map((r) => r.subject);
    expect(new Set(subjects).size).toBe(subjects.length);
  });

  // The previews exist to show what production sends. A preview set that only
  // ever renders one L2 colour band would hide two thirds of the design.
  it("exercises every L2 band: nonstop, tight and long", () => {
    const html = render().map((r) => r.html).join("");
    expect(html).toContain("Nonstop");
    expect(html).toContain("Calgary 40m");
    expect(html).toContain("Saskatoon 6h55");
    expect(html).toContain("#9A5B00");
  });

  it("marks every preview so a fabricated fare cannot be mistaken for a real one", () => {
    for (const r of render()) {
      expect(r.html).toContain("Preview");
    }
  });

  it("carries the client-facing footer, so the preview shows what a client sees", () => {
    for (const r of render()) {
      expect(r.html).toContain("Unsubscribe");
      expect(r.html).toMatch(/FW-[0-9A-Z]{4}-[0-9A-Z]{4}/);
    }
  });

  // A preview that could actually unsubscribe a real watch would be a trap:
  // these land in the owner's inbox and get clicked while checking layout.
  it("cannot unsubscribe anything real", () => {
    for (const p of PREVIEW_EMAILS) {
      expect(p.fields.unsubscribeUrl).toContain("/u/preview");
    }
  });

  it("uses the real renderer, so a format change cannot bypass the preview", () => {
    for (const r of render()) {
      expect(r.html).toContain("DM Sans");
      expect(r.subject.length).toBeGreaterThan(0);
    }
  });
});
