import { describe, it, expect } from "vitest";
import { renderAlertEmail } from "./email";

describe("renderAlertEmail", () => {
  // Removed 2026-12-06 at Ryan's instruction. It never reached a client --
  // both active client watches have median_threshold_pct NULL, so dealPct was
  // always undefined for them and the badge never rendered. It existed only
  // in fabricated previews. This guard stops it reappearing.
  it("never shows a percentage-off badge, on any shape", () => {
    const shapes = [
      { price: 299, isDeal: true, medianPrice: 482 },
      { price: 299, isDeal: true },
      { price: 612, isDeal: false },
      { isDeal: false, note: "No flights found." },
    ];
    for (const extra of shapes) {
      const { subject, html } = renderAlertEmail({
        jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
        dateOut: "2026-12-21", dateIn: "2027-01-08", ...extra,
      } as never);
      expect(html).not.toContain("OFF USUAL");
      expect(html).not.toMatch(/\d+% OFF/);
      expect(subject).not.toContain("OFF");
    }
  });

  // The subject is the only part most people read: a phone list shows about
  // 35 characters. It carries the three things that decide whether the email
  // gets opened -- price, where to, and when -- and nothing else. City names
  // rather than IATA codes, because the recipients are not aviation people
  // and "YYZ" means nothing to them.
  // A calendar screen that finds nothing near the cap reports the WINDOW it
  // searched -- up to 180 days -- not an itinerary, because there is no
  // itinerary to report. Rendering those two dates as DEPART and RETURN told
  // the client they were flying out on Boxing Day and back in June, directly
  // above a note saying "for a 14-day trip". The email contradicted itself.
  describe("a search window rather than a chosen trip", () => {
    const windowed = {
      jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
      dateOut: "2026-12-26", dateIn: "2027-06-24",
      isDeal: false as const, searchWindowTripDays: 14,
      note: "Screened 180 date pair(s) for a 14-day trip. Nothing near the cap.",
    };

    it("does not claim a 180-day trip in the subject", () => {
      const { subject } = renderAlertEmail({ ...windowed, price: 495 });
      expect(subject).toBe("Checked: $495 to Toronto \u00b7 14-day trip");
      expect(subject).not.toContain("Jun");
    });

    it("says the trip length even when nothing was found at all", () => {
      const { subject } = renderAlertEmail(windowed);
      expect(subject).toBe("No flights: Toronto \u00b7 14-day trip");
    });

    it("labels the window's bounds as earliest and latest, not depart and return", () => {
      const { html } = renderAlertEmail({ ...windowed, price: 495 });
      expect(html).toContain("EARLIEST");
      expect(html).toContain("LATEST");
      expect(html).not.toContain("DEPART");
      expect(html).not.toContain(">RETURN<");
    });

    it("still shows the window's real bounds under those labels", () => {
      const { html } = renderAlertEmail({ ...windowed, price: 495 });
      expect(html).toContain("Sat, Dec 26");
      expect(html).toContain("Thu, Jun 24");
    });

    it("leaves a normal round trip labelled depart and return", () => {
      const { subject, html } = renderAlertEmail({
        jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
        dateOut: "2026-12-26", dateIn: "2027-01-05", price: 495, isDeal: true,
      });
      expect(html).toContain("DEPART");
      expect(html).toContain("RETURN");
      expect(html).not.toContain("EARLIEST");
      expect(subject).toBe("$495 to Toronto \u00b7 26 Dec\u20135 Jan");
    });
  });

  // The subject and the body must name the same place the same way, and a
  // price that appears in one must appear in the other. Both of these were
  // broken in opposite directions: `note` doubled as a switch that suppressed
  // the price block even when a price was known, and the body headline stayed
  // on IATA codes after the subject moved to city names.
  describe("consistency between subject and body", () => {
    const base = {
      jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
      dateOut: "2026-12-21", dateIn: "2027-01-08",
    };

    it("shows a price in the body whenever the subject carries one", () => {
      const withNote = {
        ...base, price: 900, isDeal: false as const, searchWindowTripDays: 14,
        note: "Screened 180 date pair(s) for a 14-day trip. Nothing near the cap.",
      };
      const { subject, html } = renderAlertEmail(withNote);
      expect(subject).toContain("$900");
      expect(html).toContain("&nbsp;CAD");
      expect(html).toContain(">$900<");
    });

    it("still shows no price block when there is genuinely no price", () => {
      const { subject, html } = renderAlertEmail({
        ...base, isDeal: false, note: "No flights found for these dates.",
      });
      expect(subject).not.toMatch(/\$\d/);
      expect(html).not.toContain("&nbsp;CAD");
      expect(html).not.toContain("$0");
    });

    it("keeps the note's prose alongside the price rather than instead of it", () => {
      const { html } = renderAlertEmail({
        ...base, price: 900, isDeal: false, searchWindowTripDays: 14,
        note: "Nothing near the cap.",
      });
      expect(html).toContain("Nothing near the cap.");
      expect(html).toContain(">$900<");
    });

    it("names the destination city in the body, as the subject does", () => {
      const { subject, html } = renderAlertEmail({ ...base, price: 299, isDeal: true });
      expect(subject).toContain("Toronto");
      expect(html).toContain("Toronto");
      expect(html).toContain("Vancouver");
    });

    // Nearby-city watches search several airports that share one city name --
    // Toronto is both YYZ and YTZ -- so the code has to stay visible or the
    // email cannot say which airport the fare is actually from.
    it("keeps the IATA codes visible alongside the city names", () => {
      const { html } = renderAlertEmail({ ...base, destination: "YTZ", price: 299, isDeal: true });
      // The codes must be VISIBLE TEXT. Asserting on "YTZ" alone passes on the
      // Google Flights href, which is not something a reader can see.
      expect(html).toContain("YVR &rarr; YTZ");
    });
  });

  // Option B: a line beneath each leg's times saying whether it is nonstop and,
  // when it is not, where it connects. 80% of the fares we alert on are not
  // direct, and the email gave no hint -- a real $475 "deal" was a 12h11m
  // overnight connection presented as "well below anything this route runs".
  describe("stops line", () => {
    const base = {
      jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
      dateOut: "2026-12-21", dateIn: "2027-01-08", price: 412, isDeal: true as const,
      departureTime: "2026-12-21 06:05", arrivalTime: "2026-12-21 14:20",
    };

    it("says Nonstop for a direct leg", () => {
      const { html } = renderAlertEmail({ ...base, outboundStops: 0, outboundLayovers: [] });
      expect(html).toContain("Nonstop");
    });

    it("names the connection airport on a one-stop leg", () => {
      const { html } = renderAlertEmail({
        ...base, outboundStops: 1, outboundLayovers: [{ code: "YXE", minutes: 415 }],
      });
      expect(html).toContain("1 stop &middot; Saskatoon");
      expect(html).not.toContain("Nonstop");
    });

    it("lists every connection in order on a multi-stop leg", () => {
      const { html } = renderAlertEmail({
        ...base, outboundStops: 2,
        outboundLayovers: [{ code: "YYC", minutes: 40 }, { code: "YUL", minutes: 95 }],
      });
      // Durations joined each connection as of the L2 design.
      expect(html).toContain("2 stops &middot; Calgary 40m, Montréal 1h35");
    });

    it("describes each leg independently", () => {
      const { html } = renderAlertEmail({
        ...base,
        returnDepartureTime: "2027-01-08 18:10", returnArrivalTime: "2027-01-08 21:45",
        outboundStops: 0, outboundLayovers: [],
        returnStops: 1, returnLayovers: [{ code: "YYC", minutes: 40 }],
      });
      expect(html).toContain("Nonstop");
      expect(html).toContain("1 stop &middot; Calgary");
    });

    // Screening reports and no-flight checks have no itinerary at all. A blank
    // or "0 stops" there would be a claim we cannot support.
    it("shows no stops line at all when the itinerary is unknown", () => {
      const { html } = renderAlertEmail({
        jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
        dateOut: "2026-12-21", dateIn: "2027-06-24", price: 900, isDeal: false,
        searchWindowTripDays: 14, note: "Nothing near the cap.",
      });
      expect(html).not.toContain("Nonstop");
      expect(html).not.toMatch(/\d+ stops?/);
    });

    it("still shows the stops line when a connection has no named airport", () => {
      const { html } = renderAlertEmail({ ...base, outboundStops: 1, outboundLayovers: [] });
      expect(html).toContain("1 stop");
    });
  });

  // L2, chosen 2026-12-06: the duration in the text, and COLOUR alone marking
  // a connection as tight or long. The tradeoff was raised and accepted --
  // colour does not survive a plain-text part or a colour-blind reader, so
  // this degrades to "duration only" rather than to nothing.
  describe("layover duration", () => {
    const base = {
      jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
      dateOut: "2026-12-21", dateIn: "2027-01-08", price: 412, isDeal: true as const,
      departureTime: "2026-12-21 06:05", arrivalTime: "2026-12-21 14:20",
    };
    const TIGHT = "#9A5B00";
    const NORMAL = "#097050";

    it("shows minutes under an hour", () => {
      const { html } = renderAlertEmail({ ...base, outboundStops: 1, outboundLayovers: [{ code: "YYC", minutes: 40 }] });
      expect(html).toContain("1 stop &middot; Calgary 40m");
    });

    it("shows hours and minutes over an hour", () => {
      const { html } = renderAlertEmail({ ...base, outboundStops: 1, outboundLayovers: [{ code: "YXE", minutes: 415 }] });
      expect(html).toContain("1 stop &middot; Saskatoon 6h55");
    });

    it("drops a zero minute remainder rather than writing 2h00", () => {
      const { html } = renderAlertEmail({ ...base, outboundStops: 1, outboundLayovers: [{ code: "YYC", minutes: 120 }] });
      expect(html).toContain("1 stop &middot; Calgary 2h");
      expect(html).not.toContain("2h00");
    });

    it("colours a sub-hour connection as tight", () => {
      const { html } = renderAlertEmail({ ...base, outboundStops: 1, outboundLayovers: [{ code: "YYC", minutes: 40 }] });
      expect(html).toMatch(new RegExp(`color:${TIGHT}[^>]*>\\s*1 stop &middot; Calgary 40m`));
    });

    it("colours a four-hour-plus connection as long", () => {
      const { html } = renderAlertEmail({ ...base, outboundStops: 1, outboundLayovers: [{ code: "YXE", minutes: 415 }] });
      expect(html).toMatch(new RegExp(`color:${TIGHT}[^>]*>\\s*1 stop &middot; Saskatoon 6h55`));
    });

    it("leaves a comfortable connection in the normal colour", () => {
      const { html } = renderAlertEmail({ ...base, outboundStops: 1, outboundLayovers: [{ code: "YYC", minutes: 130 }] });
      expect(html).toMatch(new RegExp(`color:${NORMAL}[^>]*>\\s*1 stop &middot; Calgary 2h10`));
    });

    // The worst connection decides the colour: a 40m scramble is still a
    // scramble even if the other sit is comfortable.
    it("flags the leg when any one connection is tight", () => {
      const { html } = renderAlertEmail({
        ...base, outboundStops: 2,
        outboundLayovers: [{ code: "YYC", minutes: 35 }, { code: "YWG", minutes: 120 }],
      });
      expect(html).toContain("2 stops &middot; Calgary 35m, Winnipeg 2h");
      expect(html).toContain(TIGHT);
    });

    it("still renders when a layover has no duration", () => {
      const { html } = renderAlertEmail({ ...base, outboundStops: 1, outboundLayovers: [{ code: "YYC", minutes: 0 }] });
      expect(html).toContain("1 stop &middot; Calgary");
    });

    it("keeps Nonstop in the normal colour", () => {
      const { html } = renderAlertEmail({ ...base, outboundStops: 0, outboundLayovers: [] });
      expect(html).toMatch(new RegExp(`color:${NORMAL}[^>]*>\\s*Nonstop`));
    });
  });

  // The email is read on a phone far more often than on a desktop, and a
  // fixed pixel width cannot shrink to fit one.
  describe("mobile layout", () => {
    const base = {
      jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
      dateOut: "2026-12-21", dateIn: "2027-01-08", price: 412, isDeal: true as const,
      ref: "FW-7F3A-21B4", unsubscribeUrl: "https://farewatch.ryanxu.dev/u/abc",
    };

    // width:580px wins over max-width:580px, so the body stayed 580 wide on a
    // 390px screen and the client squeezed everything -- which is what made
    // the footer reference collide with the Unsubscribe link.
    it("lets the body shrink below its maximum width", () => {
      const { html } = renderAlertEmail(base);
      expect(html).toContain("max-width:580px");
      expect(html).toContain("width:100%; max-width:580px");
      // "max-width:580px" CONTAINS "width:580px", so a plain substring check
      // passes against the fixed width it is meant to forbid.
      expect(html).not.toMatch(/(?<!max-)width:580px/);
    });

    // Without a width on the left cell the two split by content, so the
    // reference sat next to the link instead of at the right edge.
    it("pushes the reference to the right edge of the footer", () => {
      const { html } = renderAlertEmail(base);
      const footer = html.slice(html.indexOf("Unsubscribe") - 400);
      expect(footer).toContain("width:100%");
      expect(footer).toContain('align="right"');
    });

    it("keeps the reference on one line", () => {
      const { html } = renderAlertEmail(base);
      const cell = html.slice(html.indexOf("FW-7F3A-21B4") - 300, html.indexOf("FW-7F3A-21B4"));
      expect(cell).toContain("white-space:nowrap");
    });
  });

  // Nothing is converted anywhere: SerpApi quotes in the currency the watch
  // asked for, so the email must name that one and not dollars.
  describe("currency", () => {
    const base = {
      jobLabel: "YVR to CDG", origin: "YVR", destination: "CDG",
      dateOut: "2027-05-10", dateIn: "2027-05-20", price: 640, isDeal: true as const,
    };

    it("names the currency the fare was quoted in", () => {
      const { html } = renderAlertEmail({ ...base, currency: "EUR" });
      expect(html).toContain("640");
      expect(html).toContain("EUR");
      expect(html).not.toContain("CAD");
    });

    it("still says dollars when nothing was stated", () => {
      const { html } = renderAlertEmail(base);
      expect(html).toContain("CAD");
    });

    it("says it in the status report too", () => {
      const { html } = renderAlertEmail({ ...base, isDeal: false, currency: "EUR" });
      expect(html).not.toContain("CAD");
    });
  });

  // Design E-B, chosen 2026-12-07. Two facts SerpApi has always returned and
  // the email has never shown: whole-journey elapsed time, and the flight
  // numbers. They sit below a hairline so a skimmer's eye never has to go
  // there -- stop count and price stay the headline.
  describe("duration and flight numbers", () => {
    const base = {
      jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
      dateOut: "2026-12-21", dateIn: "2027-01-08", price: 412, isDeal: true as const,
      outboundStops: 1,
      outboundLayovers: [{ code: "YYC", minutes: 80 }],
      outboundTotalMinutes: 515,
      outboundFlightNumbers: ["AC 210", "AC 557"],
      returnStops: 0,
      returnLayovers: [],
      returnTotalMinutes: 255,
      returnFlightNumbers: ["AC 123"],
    };

    it("says how long the whole journey takes", () => {
      const { html } = renderAlertEmail(base);
      expect(html).toContain("8h35 total");
      expect(html).toContain("4h15 total");
    });

    // Stop count alone does not separate a 4h35 nonstop from a 12h30
    // one-stop, which the captured fixture has on the same route and day.
    it("is not the same thing as the stops line", () => {
      const { html } = renderAlertEmail(base);
      expect(html).toContain("1 stop");
      expect(html).toContain("Nonstop");
    });

    it("lists the flights, in order", () => {
      const { html } = renderAlertEmail(base);
      expect(html).toContain("AC 210 &middot; AC 557");
      expect(html).toContain("AC 123");
    });

    it("shows neither line when neither fact was returned", () => {
      const { html } = renderAlertEmail({
        ...base, outboundTotalMinutes: undefined, outboundFlightNumbers: undefined,
        returnTotalMinutes: undefined, returnFlightNumbers: undefined,
      });
      expect(html).not.toContain("total");
    });

    // An hour and a half is "1h30", never "1h30m" and never "90m".
    it("writes a duration the way a timetable does", () => {
      const { html } = renderAlertEmail({ ...base, outboundTotalMinutes: 90 });
      expect(html).toContain("1h30 total");
      expect(html).not.toContain("90m total");
    });
  });

  // Months after subscribing, the footer of an old email is the only place a
  // recipient can still find out what is held about them.
  describe("the privacy link", () => {
    const base = {
      jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
      dateOut: "2026-12-21", dateIn: "2027-01-08", price: 412, isDeal: true as const,
      ref: "FW-7F3A-21B4", unsubscribeUrl: "https://farewatch.ryanxu.dev/u/abc",
    };

    it("sits beside Unsubscribe, as an absolute URL", () => {
      const { html } = renderAlertEmail(base);
      expect(html).toContain('href="https://farewatch.ryanxu.dev/privacy"');
    });

    // Design P-A: the alert ends the same way the confirmation does.
    it("offers Edit search and prints the code", () => {
      const { html } = renderAlertEmail({
        ...base, editUrl: "https://farewatch.ryanxu.dev/edit/abc", passcode: "K4F9Q2",
      });
      expect(html).toContain('href="https://farewatch.ryanxu.dev/edit/abc"');
      expect(html).toContain("Editing asks for K4F9Q2");
    });

    it("shows no edit link when there is no code to go with it", () => {
      const { html } = renderAlertEmail({ ...base, editUrl: "https://x/edit/abc" });
      expect(html).not.toContain("Edit search");
    });

    // The owner's own jobs render with no unsubscribe link. A Privacy link
    // there would be noise on mail only one person ever reads.
    it("is absent when there is no unsubscribe link", () => {
      const { html } = renderAlertEmail({ ...base, unsubscribeUrl: undefined });
      expect(html).not.toContain("/privacy");
    });
  });

  // A one-way has no return leg. Rendering an empty RETURN column, or a date
  // range with nothing on the right of the dash, would both describe a trip
  // the person is not taking.
  describe("one-way", () => {
    const oneWay = {
      jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
      dateOut: "2027-05-10", price: 232, isDeal: true as const,
      departureTime: "2027-05-10 06:05", arrivalTime: "2027-05-10 14:20",
      outboundStops: 0, outboundLayovers: [],
    };

    it("says one way in the subject, with a single date", () => {
      const { subject } = renderAlertEmail(oneWay);
      expect(subject).toBe("$232 to Toronto \u00b7 10 May, one way");
    });

    it("shows no RETURN column at all", () => {
      const { html } = renderAlertEmail(oneWay);
      expect(html).toContain("DEPART");
      expect(html).not.toContain(">RETURN<");
    });

    it("does not invent a return date", () => {
      const { html } = renderAlertEmail(oneWay);
      expect(html).not.toContain("undefined");
      expect(html).not.toContain("NaN");
      expect(html).not.toContain("Invalid Date");
    });

    it("still carries the outbound stops", () => {
      const { html } = renderAlertEmail({
        ...oneWay, outboundStops: 1, outboundLayovers: [{ code: "YYC", minutes: 95 }],
      });
      expect(html).toContain("1 stop &middot; Calgary 1h35");
    });

    it("leaves a return trip untouched", () => {
      const { subject, html } = renderAlertEmail({ ...oneWay, dateIn: "2027-05-24" });
      expect(subject).toBe("$232 to Toronto \u00b7 10\u201324 May");
      expect(html).toContain(">RETURN<");
    });
  });

  describe("subject", () => {
    const base = {
      origin: "YVR", destination: "YYZ", jobLabel: "YVR to YYZ",
      dateOut: "2026-12-26", dateIn: "2027-01-05",
    };

    it("leads with the price and the destination city on a deal", () => {
      const { subject } = renderAlertEmail({ ...base, price: 495, isDeal: true, medianPrice: 820 });
      expect(subject).toBe("$495 to Toronto \u00b7 26 Dec\u20135 Jan");
    });

    it("marks a status check with one short prefix and keeps the same shape", () => {
      const { subject } = renderAlertEmail({ ...base, price: 495, isDeal: false });
      expect(subject).toBe("Checked: $495 to Toronto \u00b7 26 Dec\u20135 Jan");
    });

    it("says there were no flights rather than showing a price of nothing", () => {
      const { subject } = renderAlertEmail({ ...base, isDeal: false, note: "No flights found for these dates." });
      expect(subject).toBe("No flights: Toronto \u00b7 26 Dec\u20135 Jan");
    });

    // The return date is what distinguishes one trip length from another: a
    // client watching the same route over a 10-day and a 17-day window got two
    // identical subjects before this.
    it("names the month once when both legs fall inside it", () => {
      const { subject } = renderAlertEmail({ ...base, dateOut: "2027-02-14", dateIn: "2027-02-28", price: 1180, isDeal: true });
      expect(subject).toBe("$1180 to Toronto \u00b7 14\u201328 Feb");
    });

    it("names both months when the trip crosses one", () => {
      const { subject } = renderAlertEmail({ ...base, dateOut: "2027-02-26", dateIn: "2027-03-04", price: 300, isDeal: true });
      expect(subject).toBe("$300 to Toronto \u00b7 26 Feb\u20134 Mar");
    });

    it("shows one date for a same-day return rather than a range of nothing", () => {
      const { subject } = renderAlertEmail({ ...base, dateOut: "2027-02-14", dateIn: "2027-02-14", price: 300, isDeal: true });
      expect(subject).toBe("$300 to Toronto \u00b7 14 Feb");
    });

    // A phone shows roughly 35 characters. A deal subject must fit inside that
    // whole -- it is the one that has to earn an open. A status check may run
    // over, and when it does the tail that gets cut is the return date, with
    // the price and city intact. That ordering is the point.
    it("fits a phone's preview on a deal, even at the worst case", () => {
      const { subject } = renderAlertEmail({
        ...base, destination: "SFO", dateOut: "2026-12-26", dateIn: "2027-01-12",
        price: 1234, isDeal: true,
      });
      expect(subject).toBe("$1234 to San Francisco \u00b7 26 Dec\u201312 Jan");
      expect(subject.length).toBeLessThanOrEqual(38);
    });

    it("keeps price and city ahead of the truncation point on a long status check", () => {
      const { subject } = renderAlertEmail({
        ...base, destination: "SFO", dateOut: "2026-12-26", dateIn: "2027-01-12",
        price: 1234, isDeal: false,
      });
      expect(subject.slice(0, 35)).toContain("$1234");
      expect(subject.slice(0, 35)).toContain("San Francisco");
    });

    it("never carries the note body, however long that note is", () => {
      const note = "Screened 1 day pair over 180 days; cheapest calendar estimate was $495.";
      const { subject } = renderAlertEmail({ ...base, price: 495, isDeal: false, note });
      expect(subject).not.toContain("Screened");
      expect(subject).not.toContain("180");
    });

    it("falls back to the airport code when the destination is not a known airport", () => {
      const { subject } = renderAlertEmail({ ...base, destination: "ZZZ", price: 495, isDeal: true });
      expect(subject).toContain("to ZZZ");
    });
  });

  it("renders a deal email with price and CTA", () => {
    const { subject, html } = renderAlertEmail({
      jobLabel: "YVR to Hong Kong", origin: "YVR", destination: "HKG",
      dateOut: "2026-12-04", dateIn: "2026-12-18", price: 340,
      isDeal: true, medianPrice: 1172,
    });
    expect(subject).toContain("340");
    expect(html).toContain("$340");
    expect(html).toContain("google.com/travel/flights");
  });

  it("renders a plain recap when isDeal is false, with no deal badge", () => {
    const { subject, html } = renderAlertEmail({
      jobLabel: "YVR to Hong Kong", origin: "YVR", destination: "HKG",
      dateOut: "2026-12-04", dateIn: "2026-12-18", price: 912,
      isDeal: false,
    });
    expect(subject.toLowerCase()).toContain("checked");
    expect(html).not.toContain("OFF USUAL");
    expect(html).toContain("$912");
  });

  it("renders a note-based recap with no price, and no literal $0, when no offers were found", () => {
    const { subject, html } = renderAlertEmail({
      jobLabel: "YVR to Hong Kong", origin: "YVR", destination: "HKG",
      dateOut: "2026-12-04", dateIn: "2026-12-18",
      isDeal: false, note: "No flights found for these dates.",
    });
    expect(html).not.toContain("$0");
    expect(subject).not.toContain("$0");
    expect(html).toContain("No flights found for these dates.");
  });

  it("renders a sensible deal sentence even when no medianPrice is available", () => {
    const { html } = renderAlertEmail({
      jobLabel: "YVR to Hong Kong", origin: "YVR", destination: "HKG",
      dateOut: "2026-12-04", dateIn: "2026-12-18", price: 340,
      isDeal: true,
    });
    expect(html).not.toContain("usual  this route");
    expect(html).not.toMatch(/usual\s{2,}this route/);
  });

  it("never mentions the data source anywhere in the email", () => {
    const { subject, html } = renderAlertEmail({
      jobLabel: "YVR to Hong Kong", origin: "YVR", destination: "HKG",
      dateOut: "2026-12-04", dateIn: "2026-12-18", price: 340,
      isDeal: true, medianPrice: 1172,
    });
    expect(html.toLowerCase()).not.toContain("serpapi");
    expect(subject.toLowerCase()).not.toContain("serpapi");
  });

  it("shows the weekday for depart, arrive, and return dates", () => {
    const { html } = renderAlertEmail({
      jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
      dateOut: "2026-12-19", dateIn: "2027-01-04", price: 299,
      isDeal: true,
    });
    expect(html).toContain("Sat, Dec 19");
    expect(html).toContain("Mon, Jan 4");
  });

  it("shows outbound takeoff/landing clock times under Depart when available", () => {
    const { html } = renderAlertEmail({
      jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
      dateOut: "2026-12-19", dateIn: "2027-01-04", price: 299,
      isDeal: true,
      departureTime: "2026-12-19 06:05",
      arrivalTime: "2026-12-19 14:20",
    });
    expect(html).toContain("🛫 YVR 6:05 AM");
    expect(html).toContain("🛬 YYZ 2:20 PM");
  });

  it("omits takeoff/landing lines under Return when return-leg times aren't provided", () => {
    const { html } = renderAlertEmail({
      jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
      dateOut: "2026-12-19", dateIn: "2027-01-04", price: 299,
      isDeal: true,
      departureTime: "2026-12-19 06:05",
      arrivalTime: "2026-12-19 14:20",
    });
    expect(html).not.toContain("🛫 YYZ");
    expect(html).not.toContain("🛬 YVR");
    expect(html).not.toContain("undefined");
  });

  it("shows return-leg takeoff/landing (reversed airports) when provided", () => {
    const { html } = renderAlertEmail({
      jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
      dateOut: "2026-12-19", dateIn: "2027-01-04", price: 299,
      isDeal: true,
      departureTime: "2026-12-19 06:05",
      arrivalTime: "2026-12-19 14:20",
      returnDepartureTime: "2027-01-04 18:10",
      returnArrivalTime: "2027-01-04 21:45",
    });
    expect(html).toContain("🛫 YYZ 6:10 PM");
    expect(html).toContain("🛬 YVR 9:45 PM");
  });

  it("falls back to full bottom padding on the date row when no leg times are provided at all", () => {
    const { html } = renderAlertEmail({
      jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
      dateOut: "2026-12-19", dateIn: "2027-01-04", price: 299,
      isDeal: true,
    });
    expect(html).not.toContain("🛫");
    expect(html).not.toContain("🛬");
    expect(html).not.toContain("undefined");
  });
});

describe("unsubscribe link", () => {
  const base = {
    jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
    dateOut: "2026-12-19", dateIn: "2027-01-04", price: 444, isDeal: true,
  };

  it("renders an unsubscribe link when the watch has one", () => {
    const { html } = renderAlertEmail({ ...base, unsubscribeUrl: "https://example.test/u/abc123" });
    expect(html).toContain("https://example.test/u/abc123");
    expect(html).toContain("Unsubscribe");
  });

  it("omits it entirely when there is none, rather than linking nowhere", () => {
    // hkgWatch and cxWatch mail the owner, not a subscriber -- there is no
    // watch row and nothing to unsubscribe from.
    const { html } = renderAlertEmail(base);
    expect(html).not.toContain("Unsubscribe");
  });

  it("escapes the url so a crafted token cannot break out of the href", () => {
    const { html } = renderAlertEmail({ ...base, unsubscribeUrl: 'https://x/u/a"><script>' });
    expect(html).not.toContain('"><script>');
  });
});

describe("calendar-screened provenance label", () => {
  const base = {
    jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
    dateOut: "2026-12-19", dateIn: "2027-01-04", price: 506, isDeal: true,
  };

  it("labels a deal email that came through calendar screening", () => {
    const { html } = renderAlertEmail({ ...base, screenedByCalendar: true });
    expect(html).toContain("Calendar screened");
  });

  it("puts the label in the footer, below the message, not in the eyebrow", () => {
    // Option C, chosen 2026-12-05. Placement is the whole point of the choice,
    // so assert it rather than merely that the string exists somewhere.
    const { html } = renderAlertEmail({ ...base, screenedByCalendar: true });
    const footerCopy = html.indexOf("Farewatch watches this route");
    const label = html.indexOf("Calendar screened");
    const eyebrow = html.indexOf("Flight Deal");
    expect(footerCopy).toBeGreaterThan(-1);
    expect(label).toBeGreaterThan(footerCopy);
    expect(label).toBeGreaterThan(eyebrow);
  });

  it("labels a non-deal report the same way", () => {
    const { html } = renderAlertEmail({
      ...base, isDeal: false, note: "Nothing near the cap.", screenedByCalendar: true,
    });
    expect(html).toContain("Calendar screened");
  });

  it("shows no label when the email came from the per-date-pair path", () => {
    // The default. Every email sent before this feature, and every email from
    // a watch the planner declines, must look exactly as it did.
    expect(renderAlertEmail(base).html).not.toContain("Calendar screened");
    expect(renderAlertEmail({ ...base, screenedByCalendar: false }).html).not.toContain("Calendar screened");
  });
});

describe("Soft consumer theme", () => {
  const base = {
    jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
    dateOut: "2026-12-26", dateIn: "2027-01-11", price: 495, isDeal: true,
  };

  it("uses the approved palette", () => {
    const { html } = renderAlertEmail(base);
    expect(html).toContain("#EEF3F0"); // ground
    expect(html).toContain("#10233F"); // ink
    expect(html).toContain("#0FBF8F"); // accent
  });

  it("leaves no trace of the old cream-and-Georgia template", () => {
    // Without this, a regression to the previous theme passes every other
    // test in this file, because they all assert content rather than styling.
    const { html } = renderAlertEmail(base);
    expect(html).not.toContain("Georgia");
    expect(html).not.toContain("#f7f4ee");
    expect(html).not.toContain("#1c1a17");
  });

  it("leads with the route rather than the job label", () => {
    const { html } = renderAlertEmail(base);
    // The headline now leads with the city, with "YVR -> YYZ" on a second
    // muted line; the assertion is still that the route precedes the price.
    const route = html.indexOf("Vancouver <span");
    const price = html.indexOf("$495");
    expect(route).toBeGreaterThan(-1);
    expect(route).toBeLessThan(price);
  });

  it("still degrades to a system sans when the webfont is stripped", () => {
    // Gmail and Outlook drop @font-face; the stack has to carry them.
    const { html } = renderAlertEmail(base);
    expect(html).toContain("'DM Sans'");
    expect(html).toContain("Helvetica, Arial, sans-serif");
  });
});

describe("W2 two-tone wordmark", () => {
  const base = {
    jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
    dateOut: "2026-12-26", dateIn: "2027-01-11", price: 495, isDeal: true,
  };

  it("renders the wordmark in two tones", () => {
    const { html } = renderAlertEmail(base);
    expect(html).toContain(">fare<");
    expect(html).toContain(">watch<");
  });

  it("uses the accessible mint for the watch half, not the brand accent", () => {
    // #0FBF8F as TEXT is 2.37:1 on white and 2.11:1 on the page ground --
    // both fail WCAG AA, which needs 4.5. #097050 is 6.10:1 and 5.43:1.
    // The bright accent stays correct for FILLS (buttons, pills); it is only
    // wrong for small text.
    const { html } = renderAlertEmail(base);
    const mastheadEnd = html.indexOf("Flight Deal");
    const masthead = html.slice(0, mastheadEnd);
    expect(masthead).toContain("#097050");
    expect(masthead).not.toContain("#0FBF8F");
  });

  it("drops the placeholder dot that stood in for a logo", () => {
    const { html } = renderAlertEmail(base);
    const masthead = html.slice(0, html.indexOf("Flight Deal"));
    expect(masthead).not.toContain("border-radius:6px");
  });
});

describe("client/search reference in the footer", () => {
  const base = {
    jobLabel: "YVR to YYZ", origin: "YVR", destination: "YYZ",
    dateOut: "2026-12-26", dateIn: "2027-01-11", price: 495, isDeal: true,
  };

  it("renders the reference when one is supplied", () => {
    const { html } = renderAlertEmail({ ...base, ref: "FW-7F3A-21B4" });
    expect(html).toContain("FW-7F3A-21B4");
  });

  it("puts it in the footer, after the message", () => {
    const { html } = renderAlertEmail({ ...base, ref: "FW-7F3A-21B4" });
    expect(html.indexOf("FW-7F3A-21B4")).toBeGreaterThan(html.indexOf("Farewatch watches this route"));
  });

  it("omits the footer row entirely when there is neither ref nor unsubscribe link", () => {
    // hkgWatch and cxWatch mail the owner and have no watch row at all.
    const { html } = renderAlertEmail(base);
    expect(html).not.toContain("FW-");
  });

  it("escapes a crafted ref rather than letting it into the markup", () => {
    const { html } = renderAlertEmail({ ...base, ref: "<script>x</script>" });
    expect(html).not.toContain("<script>x</script>");
  });

  /**
   * The link used to appear only on a deal. A status report would say "the
   * cheapest was $812" and give no way to go and look at it, which is the
   * first thing anyone wants to do on reading the number.
   */
  describe("the flight link on a non-deal", () => {
    const report = {
      jobLabel: "YVR to PEK", origin: "YVR", destination: "PEK",
      dateOut: "2027-01-04", dateIn: "2027-01-18", price: 812, isDeal: false as const,
    };
    const linkFor = (html: string) => /google\.com\/travel\/flights/.test(html);

    it("is absent unless the search asked for it", () => {
      expect(linkFor(renderAlertEmail(report).html)).toBe(false);
    });

    it("appears when the search asked for it", () => {
      const { html } = renderAlertEmail({ ...report, alwaysLink: true });
      expect(linkFor(html)).toBe(true);
      expect(html).toContain("2027-01-04");
    });

    it("is always there on a deal, asked for or not", () => {
      expect(linkFor(renderAlertEmail({ ...report, isDeal: true }).html)).toBe(true);
    });

    // A screened sweep that found nothing has no itinerary -- its "dates" are
    // the window searched. Linking those as a departure and a return would
    // offer a 180-day trip nobody asked for.
    it("stays away when there is no date pair to link to", () => {
      const { html } = renderAlertEmail({
        ...report, price: undefined, alwaysLink: true,
        dateOut: "2026-12-10", dateIn: "2027-06-07", searchWindowTripDays: 14,
        note: "Screened 180 date pairs. Nothing near the cap.",
      });
      expect(linkFor(html)).toBe(false);
    });
  });
});
