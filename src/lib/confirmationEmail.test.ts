import { describe, it, expect } from "vitest";
import { renderConfirmationEmail } from "./confirmationEmail";

/**
 * Design F-A, chosen 2026-12-07. One email per subscriber, sent on approval
 * and never on submission -- so its job is "this is live now", not "we heard
 * you", and it is the only mail a person gets until a fare actually drops.
 */
const base = {
  origin: "YVR",
  destination: "YYZ",
  departStart: "2027-03-01",
  departEnd: "2027-05-29",
  tripType: "return" as const,
  tripLengthMin: 11,
  tripLengthMax: 17,
  maxPriceCad: 900,
  unsubscribeUrl: "https://farewatch.ryanxu.dev/u/abc",
};

describe("renderConfirmationEmail", () => {
  it("says what it is in the subject, briefly", () => {
    const { subject } = renderConfirmationEmail(base);
    expect(subject).toBe("Now watching: Toronto · 1 Mar–29 May");
  });

  it("leads with the fact that it is running", () => {
    const { html } = renderConfirmationEmail(base);
    expect(html).toContain("We&rsquo;re watching this for you.");
    expect(html).toContain("NOW WATCHING");
  });

  it("reads the search back", () => {
    const { html } = renderConfirmationEmail(base);
    expect(html).toContain("Vancouver &rarr; Toronto");
    expect(html).toContain("1 Mar &ndash; 29 May 2027");
    expect(html).toContain("14 nights, &plusmn; 3");
    expect(html).toContain("$900 CAD");
  });

  // Same rule the request body and the form's own summary follow: a one-way
  // has no length, and stating one describes a trip nobody asked for.
  it("says nothing about trip length on a one-way", () => {
    const { html } = renderConfirmationEmail({
      ...base, tripType: "one_way", tripLengthMin: null, tripLengthMax: null,
    });
    expect(html).not.toContain("nights");
    expect(html).toContain("Vancouver &rarr; Toronto");
  });

  it("names the year twice when the window crosses one", () => {
    const { html } = renderConfirmationEmail({
      ...base, departStart: "2027-12-20", departEnd: "2028-01-10",
    });
    expect(html).toContain("20 Dec 2027 &ndash; 10 Jan 2028");
  });

  it("carries the same footer as a fare alert", () => {
    const { html } = renderConfirmationEmail(base);
    expect(html).toContain('href="https://farewatch.ryanxu.dev/u/abc"');
    expect(html).toContain('href="https://farewatch.ryanxu.dev/privacy"');
  });

  // Design P-A: a third link, with the code printed beneath it. This is the
  // email most likely to be kept, so it is the one that must carry both.
  it("offers the edit link and prints the code", () => {
    const { html } = renderConfirmationEmail({
      ...base, editUrl: "https://farewatch.ryanxu.dev/edit/abc", passcode: "K4F9Q2",
    });
    expect(html).toContain('href="https://farewatch.ryanxu.dev/edit/abc"');
    expect(html).toContain("Edit search");
    expect(html).toContain("Editing asks for K4F9Q2");
  });

  // A code with no page to type it into, or a link with no code, would each
  // send someone to a dead end.
  it("shows neither half when either is missing", () => {
    expect(renderConfirmationEmail({ ...base, editUrl: "https://x/edit/abc" }).html)
      .not.toContain("Edit search");
    expect(renderConfirmationEmail({ ...base, passcode: "K4F9Q2" }).html)
      .not.toContain("Editing asks for");
  });

  // An exact-dates request has min === max. "± 0" is the typo the form was
  // already fixed for; it must not reappear here.
  it("drops the give-or-take when it is zero", () => {
    const { html } = renderConfirmationEmail({ ...base, tripLengthMin: 14, tripLengthMax: 14 });
    expect(html).toContain("14 nights");
    expect(html).not.toContain("&plusmn;");
  });
});
