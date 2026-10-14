import { describe, it, expect } from "vitest";
import { renderAlertEmail } from "./email";

describe("renderAlertEmail", () => {
  it("renders a deal email with price, badge, and CTA", () => {
    const { subject, html } = renderAlertEmail({
      jobLabel: "YVR to Hong Kong", origin: "YVR", destination: "HKG",
      dateOut: "2026-12-04", dateIn: "2026-12-18", price: 340, source: "serpapi",
      isDeal: true, dealPct: 71, medianPrice: 1172,
    });
    expect(subject).toContain("340");
    expect(html).toContain("$340");
    expect(html).toContain("71% OFF");
    expect(html).toContain("google.com/travel/flights");
  });

  it("renders a plain recap when isDeal is false, with no deal badge", () => {
    const { subject, html } = renderAlertEmail({
      jobLabel: "YVR to Hong Kong", origin: "YVR", destination: "HKG",
      dateOut: "2026-12-04", dateIn: "2026-12-18", price: 912, source: "serpapi",
      isDeal: false,
    });
    expect(subject.toLowerCase()).toContain("checked");
    expect(html).not.toContain("OFF USUAL");
    expect(html).toContain("$912");
  });
});
