# Farewatch — public product design

**Date:** 2026-12-01
**Status:** designs approved 2026-12-04 — alert email, admin portal, public subscribe page and
requests queue all signed off in the **Soft consumer** theme. Figma file:
`RpyiobCi4v4RFxeP9CDeCm`.

**Built and deployed since approval:** the alert email re-skinned to Soft consumer; the admin
portal rebuilt as recipient-led compact cards with the airport type-ahead wired in; a working
unsubscribe (migration 0007, GET-confirms/POST-acts, first public route); airport autocomplete on
a bundled 4,134-row OurAirports dataset; calendar screening enabled in production with a
provenance pill on the emails it produces; need-aware budget allocation; and the Worker/domain
rename to `farewatch`.

**Still outstanding:** the brand/logo page, the public subscribe page's launch (built but
deliberately admin-gated until a privacy policy and deletion path exist), double opt-in,
Turnstile, and weekend-pool calendar screening.

**Approved design decisions, 2026-12-04:**

- **Email** — the route leads as the headline, not `jobLabel`. Depart and Return stay on **one
  line at every width**, including 390px mobile; they do not stack. "only" is bold in the footer
  line ("emails **only** when a fare drops") because the promise is no-digest-no-newsletter. The
  deal prose drops the price restatement — "Well below the usual ~$575 this route runs." — since
  the figure already appears two lines above. The deal badge sits **beside** the price, not pinned
  to the opposite edge.
- **Admin** — Direction A (boarding-pass cards) wins over B and C. Cards are **compact**: route and
  cap share the top line, so the cap gets no dedicated column. Four lines per card, nothing
  decorative. This took the desktop frame from 793px to 435px for the same information.
- **Public subscribe and requests queue** — approved as specified below, including the queue's
  split interaction model (desktop table, mobile review stack).
**Scope:** four design deliverables — public subscribe page, admin page redesign, pending-requests
queue, and the Farewatch brand/logo. Delivered as a Figma draft file with desktop and mobile
variants for every design, openable as a link.

**This document specifies design artifacts, not a shipped feature.** Nothing in `src/` changes as
part of it. Ryan's request was for design ideas and a Figma draft; the behaviour described below —
a meter that enforces a cap, a queue that totals budget as it approves, an approval that starts a
real watch — is specified so the *designs are honest about it*, not because this document authorises
building it. Implementation is a separate project needing its own plan, and several of the open
questions at the end have to be settled before that plan is writable. Where a design implies
non-trivial engineering, this document says so rather than letting a mockup promise something cheap.
The three admin directions are therefore **three mockups, one of which is later built** — not three
builds.

---

## Intent, and the why

Farewatch today is a private tool. One person opens a password-gated admin page, reads a dense
seven-column table of watches he configured himself, and gets emails when a fare drops. It works.
Nothing about it is broken.

What's changing is the audience. Ryan intends to advertise Farewatch and let strangers subscribe.
That turns a config screen into a product, and it introduces a role that didn't exist before:
**Farewatch's operator**, who approves or rejects other people's requests and in doing so spends a
hard, finite API budget.

Three consequences drive every decision below.

**The admin page is now read on a phone, and written on a phone.** Ryan's stated first-two-seconds
payload, in his words: *the name of the search (who's it for), and what's the destination and
dates.* Not price cap, not weight, not status. He also said explicitly that mobile is **not**
read-only — pause, edit, and create all have to work from a phone.

**Approving a subscriber is spending money — but far less than it used to.** `buildSimplePool`
(`src/jobs/watchPool.ts:40`) takes the full cartesian product of cities, departure dates, and return
dates, one paid call per triple. The calendar-engine spike (2026-12-03, verified below) collapses
that: a single call prices up to 180 departure dates at a fixed trip length. One sweep of a watch
costs `destinations × tripLengths`, and the departure window is free. A stranger asking for a
six-month window on one route costs **one call**, where the cartesian shape would have charged
thousands. The cost is still invisible in the current UI and must stop being invisible — but what
the UI meters is now destinations and trip-length flexibility, not dates.

**This requires respeccing the watch model**, and that is a prerequisite rather than a nicety. A
watch becomes *departure window + trip length ± flex* instead of two independent date windows. That
matches how people actually plan — and how this project's own earlier jobs expressed it, with
`CX_WATCH.tripLengthDays: 22` and `HKG_WATCH.tripLengthDays: 14` — and it is the shape the calendar
engine takes. The present cartesian model also generates trip lengths nobody wants: a 7-day
departure window against a 7-day return window yields lengths from 8 to 20 days, so most of what it
prices would be declined on sight.

**Strangers are not trusted to be reasonable.** They aren't malicious; they just have no idea that
widening a date window by three days quadruples the work. The form has to make the cost legible at
the moment the choice is made, not reject it afterwards.

---

## Goals

1. An admin watch list where *who / where / when* is readable in two seconds on a phone.
2. Full edit capability on mobile — create, edit, pause, resume, delete, run-now.
3. A public subscribe page a stranger can complete on a phone without instructions, which makes the
   cost of their request legible as they build it and refuses to accept an oversized one.
4. A pending-requests queue where the operator can review the parameters of each request and see
   the budget being consumed as they approve.
5. A Farewatch identity — wordmark, glyph, colour, type — shared by all three surfaces and the
   existing alert emails.
6. Three distinct design directions for the admin list, each with a mobile variant, so Ryan reacts
   to real alternatives rather than one proposal.

## Non-goals

- **Payments.** The tier split is designed and visible ("Plus — coming soon"); nothing is wired.
  Stripe, refunds, tax, a privacy policy for storing strangers' emails and travel dates, and terms
  of service together exceed all four design deliverables combined, and nobody has subscribed yet.
- **Renaming the D1 database.** `cheap-flights-tracker-db` stays. The binding resolves on
  `database_id`; the name is cosmetic and invisible to users.
- **Rewriting the alert emails.** `renderAlertEmail` already has an aesthetic the new brand should
  inherit from, not replace.
- **A marketing landing page.** Ryan asked for a subscribe *form*. If advertising needs a page
  around it, that's a later deliverable.

## Anti-goals — things that would make this a failure even if it shipped

- A public form that lets one person consume a month of quota. Capacity is the product.
- An approve button that doesn't show what approving costs. The operator would starve the queue
  by accident.
- A mobile admin page that's a shrunken desktop table. Ryan's actual complaint was not that the
  table is broken — it's that he wants to *see* things. A 7-column table on a 390px screen sees
  nothing.
- A brand that contradicts the alert emails. The email is the product's main surface; the web
  pages are secondary. Coherence runs email → web, not the reverse.

---

## Constraints the builder must respect

**No hardcoded airports, anywhere.** Ryan was unambiguous: *"there should never be any hardcoded
airport. All search is free to pick any two origins."* Both origin and destination are free choice
on every surface. The `value="YVR"` default in the admin form (`src/admin/page.ts:67`) and the
`YVR`/`HKG`/`CAN` constants in `src/config.ts` are to be designed away, not reproduced.

**Free origin choice kills search sharing.** `runWatchesTick` phase 2 (`src/jobs/watchRunner.ts:216`)
lets one paid search score every watch with an overlapping combo. Overlap requires an identical
origin. With arbitrary origins, assume **zero** sharing in all capacity maths. The per-subscriber
figures below already assume this.

**Never reuse a price across ticks.** Established project rule, and the comment at
`src/jobs/watchRunner.ts:48` documents why: a shared result is seconds old, so no stale price ever
drives a decision. No design may imply a cached "last known price" that wasn't fetched this tick.

**Subscriber watches are simple-pool-only.** The meter's formula is exactly `buildSimplePool`.
`buildWeekendPool` enumerates Fridays and long weekends into a completely different, much smaller
pool, so a combination-product figure is simply *wrong* for any watch with a `poolType` — including
in the queue, where that figure is the operator's primary number. Public requests therefore never
set `poolType`. The weekend-rotation machinery stays available to Ryan's own watches and is absent
from the public form.

**A stranger cannot type an IATA code — airport autocomplete is required backend work.**
Confirmed and accepted 2026-12-04. The admin form's city rows are free-text three-letter inputs
because the only user knew the codes. The public form's "Flying from" / "Flying to" fields are
designed as **searchable pickers** — typing "Vancouver" finds YVR — and the approved mockup shows
them that way, so the commitment is made.

`AIRPORT_CITY_NAMES` (`src/lib/airports.ts`) holds roughly 35 airports. It is a labelling map for
existing watches, **not** a worldwide dataset, and cannot back this.

This is flagged loudly because it is plausibly the **largest single engineering item in the whole
project**, and it is invisible in a mockup: the design shows a text field with a magnifier, while
the implementation needs a bundled worldwide airport dataset (name, city, country, IATA, aliases)
or a third-party lookup API, plus a search endpoint, debounce, ranking, and a keyboard-accessible
result list. It also needs to run inside a Cloudflare Worker, so a large bundled dataset competes
with the Worker size limit and may belong in D1 or KV rather than in the bundle.
**Do not let the mockup's simplicity set the estimate.**

**The cap is destinations × trip-lengths. Dates are free.** Superseded 2026-12-03 by the calendar-
engine spike below. The old formula `cities × departDays × returnDays` applied to a per-date-pair
query shape that this project should no longer use.

| Tier | Destinations | Trip lengths | Departure window | Sweep cadence | Status |
|---|---|---|---|---|---|
| Free | 1 | 1 | any, up to 180 days | ~weekly | ships |
| Plus | 3 | 3 | any, up to 180 days | ~every 2 days | designed, not wired |

**Verified facts from the spike** (SerpApi `google_flights_calendar`, real calls on Ryan's own Free
Plan account, 2026-12-03 — 10 searches spent, account at 134/250):

- The engine works on the **Free Plan**. One call returned 21 priced date pairs for YVR→HKG,
  `round_trip_days=14`, in 0.82s, e.g.
  `{"outbound_date":"2027-03-01","return_date":"2027-03-15","price":1189,"low_price":true}`.
- **A call is always 1 search. There is no 2-search tier.** 180 departure dates requested returned
  180 priced points for 1 search.
- **The wall is range length, not Google's booking horizon.** 180 days works; 210 and 270 both
  return empty regardless of start date. 180 is the proven-safe maximum; the true wall is somewhere
  in 181–209 and was left unnarrowed to preserve quota.
- **An over-wide range is a silent paid no-op** — it returns nothing and still bills 1. So the range
  must be validated to ≤180 days *before* the call. Same class of defect as the missing date-ordering
  guard.
- **Comma-separated airport IDs do not work on this engine.** `arrival_id=HKG,TPE,ICN` and
  `departure_id=YVR,SEA` both returned empty and both billed. The regular `google_flights` engine
  accepts them; the calendar engine does not. Each destination, each origin, and each trip length is
  its own call.
- The account usage counter **lags roughly one minute**. Anything built on it must tolerate that.

**What the calendar engine does not give you**, and why stage two still exists: price only — no
itinerary, no times for the alert email, and no `price_insights`, so `appliesGoogleLowSignal`
(`src/jobs/watchRunner.ts:82`) cannot run off it. It does return `low_price` flags, true within 5%
of the lowest in range. The shape is therefore: calendar screens the window for 1 call, then a
single `google_flights` call prices the winner and supplies times and insights.

**A caution for whoever implements this.** Feeding 180 calendar points into `logPriceCheck` would
flood `price_checks` and silently change what `getRollingMedian` means — today a row is the cheapest
offer for one specific date pair, whereas a calendar point is the lowest price for that date across
the window. The median backs `medianThresholdPct` alerting, so conflating the two corrupts a live
alerting path. Decide deliberately what gets logged; do not just write the array.

**Capacity, for sizing the queue UI.** At a capped 15-call sweep once a week, one subscriber costs
~65 calls/month. Starter ($25/mo, 1,000) ≈ 15 subscribers. Developer ($75/mo, 5,000) ≈ 75.
Production ($150/mo, 15,000) ≈ 230. Roughly **$1/subscriber/month** in API cost, so a $5 Plus tier
has real margin.

**Those figures are superseded, and generously so.** They assumed per-date-pair pricing. With
calendar screening, a Free-tier subscriber (1 destination, 1 trip length, weekly) costs roughly
**5 calls/month** including the stage-two detail call. Recomputed:

| A subscriber watching | Calls/month | Capacity on one free account (250/mo) |
|---|---|---|
| 1 destination, 1 trip length | ~5 | **~50** |
| 1 destination, 3 trip lengths | ~13 | ~19 |
| 3 destinations, 3 trip lengths | ~39 | ~6 |

The headline consequence: **a single compliant free account now supports ~50 Free-tier subscribers,
where the three-account arrangement managed ~7.** Farewatch gets safer, simpler, and roughly seven
times larger at once, and at zero cost. The queue's capacity denominator is therefore real rather
than permanently exhausted, and "~weekly" is an honest claim on the free plan.

This retires the paid-plan question for a long while. When it eventually returns, SearchApi
Developer ($40/mo, 10,000 searches) is better value than any SerpApi tier, and SerpApi's
most-expensive-in-market pricing stops mattering at these volumes.

This has a direct design consequence. Cadence today is **emergent, not promised**:
`allocateCallsPerTick` (`src/lib/watchBudget.ts`) splits 3 calls per tick by `priorityWeight`, and
`estimatedDaysToFirstSweep` (`src/admin/api.ts:62`) is a derived display, not a target. Committing
to "~weekly" would mean deriving weight from a target sweep period instead — a rewrite of
`watchBudget.ts` and its tests, and it changes what the admin budget meter *means*. The designs
should therefore show cadence as an **observed estimate** ("about once a week at current budget"),
never as a guarantee, until the plan question below is settled. A queue that validates approvals
against a 21-call/day capacity will read as permanently full and make the approve flow feel broken;
that is a true reflection of today's budget, not a UI defect to design around.

**The three-free-account arrangement cannot survive going paid.** `src/config.ts:40` stitches three
free SerpApi accounts into 750 searches/month. One free account per person or entity is effectively
universal across this market, and comparable providers treat extra free accounts as grounds for
terminating all of them without notice. This is a business decision, not a design one, and it is
recorded here because it gates launch: **if Farewatch takes money, it moves to a single paid plan
first.** Developer at $75/mo covers ~75 subscribers, so it pays for itself at 15.

**Figma delivery.** The only connected Figma account is Ryan's work account
(`owner-work@example.com`, Trulioo enterprise org, Dev seat, member). He was told that a personal
product's brand drafted inside an employer's org raises IP and visibility questions, and that
enterprise link-sharing may be locked to the org — which would break "open the mobile version as a
link" — and he chose to proceed on that account. Files go in **his Drafts**, never a team space.
If prototype link-sharing turns out to be org-restricted, fall back to delivering the mobile
variants as real HTML he opens on his phone; that is also higher-fidelity for something destined
to be deployed.

---

## Deliverable 1 — public subscribe page

Mobile-first; a stranger's first contact with Farewatch, likely from a phone, from an ad.

**Fields:** their name, their email, origin, destination, departure window (start/end, ≤180 days),
trip length in days with optional ± flex, and price cap in CAD. No return window — see the model
respec above. No airport is pre-filled; origin and destination are both searchable pickers, not
code inputs.

**Country mode is excluded from the public form.** `destinationType: "country"` resolves through
`COUNTRY_CITIES` (`src/lib/countries.ts`), a hardcoded six-country map — which is itself exactly the
kind of hardcoded airport list Ryan ruled out, and expanding it worldwide is a dataset project.
Worse, a country silently expands to ~6 cities, so the meter would multiply someone's combination
count sixfold for a choice that looks like one click. Public requests pick cities. Country mode
stays an admin-only capability.

**No public surface exists today.** `src/index.ts:37-50` makes the custom domain *wholly* private:
every path on `farewatch.ryanxu.dev` is normalised under `/admin` and basic-auth is checked before
routing. A public page means carving an unauthenticated path out of that gate, and there is
currently no rate limiting or captcha anywhere in the codebase. This is design-relevant, not just
implementation detail — see the abuse-control question at the end, which decides whether the flow
has one screen or two.

**The centrepiece is no longer a combination counter.** Dates are free up to 180 days, so counting
them would meter the one thing that costs nothing — and would teach a cost model that isn't true.
What the form meters is **destinations × trip lengths**, and what it *gives away* is the window:

> Watching **Vancouver → Hong Kong**, any departure between **1 Mar and 31 Aug**, for a
> **2-week trip**. We'll check the whole window about **once a week** — free.
> Add destinations or more trip lengths? → **Plus**

This is a better offer and a simpler sentence than the old one. "Any departure in a six-month
window" is generous, true, and costs one call. The upsell moves to the axes that genuinely cost
money, and the hard cap becomes a limit on *how many things you watch* rather than how precisely
you may describe one of them — far easier for a stranger to grasp.

**Two validations are mandatory**, both because the alternative is paying for an unanswerable
question: the departure window must be ≤180 days, and the trip length must be positive. The second
replaces the missing date-ordering guard; expressing a trip as a *length* rather than a second
window makes return-before-departure unrepresentable, which is the better fix.

**Builder's call:** whether the date windows are two date inputs or a range control. A range
control makes the combination count feel physical, which is the point; two inputs are simpler and
match the admin form. Either is acceptable; the meter is not optional.

**Confirmation state** must set the expectation that approval is manual and human: the request is
queued, Ryan reviews it, and they'll get an email when the watch starts. Silence after submission
is the main way this loses people.

Because double opt-in is settled (below), this is **two screens, not one**: submitting says "check
your inbox to confirm", and only after they click does the second state say "you're in Ryan's
review queue". Both get drawn. The first screen is the higher-risk one — it is where people
assume they're done and walk away — so it must be explicit that nothing happens until they click.

## Deliverable 2 — admin page redesign, three directions

All three replace the current seven-column table. All three are delivered desktop + mobile. Shared
across all three: **route and recipient lead, price cap and priority weight recede**, and every
row's actions are reachable by thumb.

**Direction A — Boarding-pass cards.** Each watch is a card shaped like a ticket stub, perforation
and all: origin → destination in large airport-code type, dates beneath, the recipient's name in
the "passenger" position, status as a small stamp. Tapping a card opens an edit sheet. Mobile
stacks them full-width; desktop runs two-up. *Strongest on Ryan's stated two-second test, most
charming, lowest density.*

**Direction B — Editorial ledger.** Inherits the alert email's existing aesthetic — cream ground,
Georgia headline, the dotted route line. Each watch is a typographic entry rather than a table row:
the route large and serif, recipient and dates as a quieter second line, cap right-aligned against
a hairline rule. *Best brand coherence with the emails, scales past 50 rows, and the same structure
reflows to mobile with no separate layout — one design, two widths.*

**Direction C — Operator dashboard.** Leads with the thing that actually constrains the product: a
budget meter across the top showing calls spent today and days-to-next-sweep, with watches beneath
as compact rows carrying sweep-progress indicators. Mobile makes the meter a sticky header. *Most
useful for the approve-and-spend role, but it leads with budget where Ryan asked to lead with who
and where.*

**Recommendation:** B as the structural base — it already matches the emails and needs only one
layout — borrowing A's large route typography for the headline, and carrying C's budget meter as a
persistent element rather than a hero. Present all three in full regardless; Ryan asked to see
alternatives, and a recommendation he can't compare against isn't a choice.

## Deliverable 3 — pending-requests queue

Ryan's description: *"50 requests appear under the pending-requests queue section, each user is a
row and each column displays their parameters."* That is right for desktop and wrong for mobile,
and this is the one surface where the two widths need **different interaction models rather than a
reflow**.

**Desktop:** a dense table, one row per request, parameters as columns, with the computed
combination product shown as its own column — the operator's single most decision-relevant number.
Sortable by it, so the cheap requests can be cleared in a batch.

**Mobile:** a review stack. One request at a time, full-screen, approve or reject, advance. Fifty
rows by eight columns cannot be triaged on a 390px screen, but fifty individual yes/no decisions
can — and it is genuinely faster than the table for a backlog.

**Both carry a running budget total that updates as requests are approved**, showing committed
calls/day against capacity and what the queue would cost if cleared entirely. Approving must never
be possible without that number in view. When approvals would exceed capacity, the UI says so
before the click, not after.

**Approve *with edits*, not a binary yes/no.** My call, and it falls straight out of the premise: the
whole reason the cap exists is that strangers submit oversized requests. A queue that can only
accept or destroy them throws away good subscribers over a date window three days too wide. So the
operator can narrow a request — trim windows, drop a city — and approve the narrowed version, with
the combination count updating live exactly as it does on the public form. This is the same meter
component in a third place. It also means the mobile review stack is an editable card, not two
buttons, and the desktop table supports inline editing; both designs must account for that.

**Lifecycle states the designs must cover.** Rejection needs a reason field, because a rejection
email with no reason reads as a dead end. Approval sends a "your watch is live" email — a new
template inheriting `renderAlertEmail`'s chassis, not a new aesthetic. And because there are no
accounts, **every alert email needs an unsubscribe link in its footer** backed by a signed-token
route; `renderAlertEmail` has none today. That is functional, not legal garnish — subscribers will
ask, and the only alternative is Ryan editing D1 by hand. The brand deliverable should include the
footer treatment.

## Deliverable 4 — brand and logo

**Name: Farewatch.** Settled — Ryan chose `farewatch@send.ryanxu.dev` for the sender, and the
codebase rename to match is already done. No domain purchase is needed; it lives at
`farewatch.ryanxu.dev` on a domain he owns.

**Superseded 2026-12-04: the brand does not inherit the current look.** This section originally
said the identity should extend `src/lib/email.ts`'s cream ground and Georgia serif rather than
replace it. Ryan asked explicitly for design approaches that do *not* reference the existing
design, reviewed three, and chose **Soft consumer**:

| | |
|---|---|
| Ground | `#EEF3F0` pale green, surfaces `#FFFFFF` |
| Ink | `#10233F` deep navy, muted `#6B7C93` |
| Accent | `#0FBF8F` mint, white on accent |
| Type | DM Sans throughout — no serif anywhere |
| Shape | 16–18px radii on cards, 999px pills on buttons and badges |

The two rejected alternatives are kept in Figma for the record: **Departure board** (near-black,
amber, IBM Plex Mono — split-flap airport feel) and **Swiss transit** (white, signal red, Archivo
Black, zero radius). All three exist as **modes of one `Theme` variable collection**, so any frame
can be re-themed from the Figma sidebar rather than rebuilt.

This retires the "no webfont, system-safe serif" decision below: DM Sans is a webfont, which means
the web surfaces now need a font-loading strategy, and **email cannot use it at all** — the alert
template must fall back to a system sans stack and will not match the web pages exactly. That is an
accepted consequence of choosing a web-first identity, not an oversight.

**No webfont; system-safe serif only.** My call. Every surface today is a template literal in TS
with an inline `<style>` and Arial/Georgia system stacks, and `wrangler.jsonc` has no assets
binding. Email cannot use a webfont at all, and "coherence runs email → web" is worth more here
than typographic range — so the web pages stay on the same Georgia-class serif the alerts already
use, and the Worker stays a single deployable with no asset pipeline. The wordmark and glyph ship
as inline SVG, which needs no binding and scales cleanly. If Ryan later wants a licensed face, that
is a deliberate step up in build complexity, not a default.

**Deliver:** a lowercase serif wordmark; a standalone glyph legible at 16px favicon size; the
colour set formalised from the existing CSS (`#f7f4ee` ground, `#1c1a17` ink, `#8a8172` muted,
`#e3ddce` rule, plus the existing active/paused greens and sands); and a type scale covering the
large route headline down to table small-caps.

**Glyph direction, as my call unless Ryan says otherwise:** a circle with a single tick at its low
point — a watch face whose hand rests at the cheapest moment. It reads as both "watch" and
"low price", survives being tiny, and stays quiet enough to sit beside a serif wordmark. Two
alternates worth drawing for comparison: an eye set into a boarding-pass notch, and a horizon line
with one flagged point below it.

---

## What's left to the builder

- Whether the public form's date windows use range controls or paired date inputs.
- The exact grid, spacing scale, and component breakdown within each direction.
- Mobile edit affordance: bottom sheet versus full-screen route. Sheet is recommended for the
  admin list; the request queue is already full-screen on mobile by design.
- Whether the budget meter in Direction C and the queue share one component. Probably yes.
- Microcopy throughout, except the combination meter's phrasing, which is specified above because
  it carries the cost model.

## Decisions recorded as mine, not Ryan's

These were settled to keep the document buildable; each is reversible on his word.

1. Direction B recommended as the structural base.
2. Queue uses different interaction models per width rather than one responsive layout.
3. Glyph direction — watch face with a tick at the low point.
4. D1 database name left untouched.
5. `docs/` historical plans and specs left under the old project name, since rewriting them would
   falsify the record.
6. Scope is design artifacts only; three admin mockups, one later build.
7. Subscriber watches are simple-pool-only — no `poolType`, since the meter is only correct there.
8. Country mode excluded from the public form; cities only.
9. Approve-with-edits rather than binary approve/reject in the queue.
10. Priority weight recedes visually for Ryan's own watches but stays editable; for subscriber
    watches it derives from tier and is not exposed. This keeps the mobile edit sheet at roughly
    six fields instead of fourteen, which is what makes a sheet viable instead of a full-screen route.
11. No webfont — system-safe serif, wordmark and glyph as inline SVG.
12. Cadence shown as an observed estimate, never a guarantee.
13. Unsubscribe link in every alert email footer, via signed token.

## Open, and genuinely Ryan's

**Settled 2026-12-02:**

- **Currency — CAD only for v1.** The cap field is labelled `CAD` explicitly on the public form, no
  currency selector. This keeps `max_price_cad` and `isDealHit`
  (`src/jobs/watchPool.ts:135`) honest with no migration and no FX source. The cost is that a
  non-Canadian subscriber has to think in CAD; the design should state the unit next to the field
  rather than hiding it in a placeholder, and a future multi-currency change is a migration plus an
  FX decision, not a UI tweak.
- **The public subscribe page stays design-only until a privacy policy and a deletion path exist.**
  It is drawn in full and not launched. Nothing collects a stranger's name, email, or travel dates
  until those exist. This removes the launch urgency from abuse control, but not the design question.
- **Abuse control — double opt-in, plus Turnstile.** Recorded as my call. Turnstile needs no design
  (an invisible Cloudflare widget plus a server-side verify) so it is purely an implementation note.
  Double opt-in *does* need design, and it is drawn as the primary flow rather than an alternate:
  retrofitting a screen later is worse than drawing it now, and it protects the `send.ryanxu.dev`
  sending reputation, which is the one asset here that is genuinely hard to recover. The flow is
  therefore two screens — "check your inbox" then "you're in the queue" — and the queue shows only
  confirmed requests. Unconfirmed requests need their own D1 state and never reach the operator.

**Implementation backlog created by the approved designs** (none of this is built):

1. **Airport autocomplete** for "Flying from" / "Flying to" — see the constraint above. Largest
   single item; needs a dataset decision (bundle vs D1/KV vs third-party API) before estimating.
2. **Working unsubscribe** — a signed-token route, a state change in D1, a landing page, and a
   footer link in every alert email. `renderAlertEmail` has none of this today, and the watch path
   has no account system to hang it off.
3. **Double opt-in** — a pending-unconfirmed state in D1, a confirmation email template, and the
   two-screen flow the approved design shows.
4. **Public route carved out of the auth gate** — `src/index.ts:37-50` currently normalises every
   path on the custom domain under `/admin` behind basic auth; there is no unauthenticated surface.
5. **Turnstile** on the public form — no design impact, but no rate limiting or captcha exists.
6. **Cost-per-sweep computation** surfaced in the queue, derived as destinations × trip-lengths.
7. **Theme application to real HTML/CSS** — DM Sans needs a font-loading strategy on the web, and
   an email-safe fallback stack.

**Settled 2026-12-03 — capacity.** The queue and budget meter count against **today's free setup**,
not a paid plan: 21 searches/day, 3 accounts × 7. Both the admin budget line and the queue's
capacity bar display that number, and the queue is designed to say plainly when approving the
pending stack would exceed it. This is also why the calendar-screening work matters — it is what
makes that 21/day stretch far enough for the free tier to be honest.

Also open, but not blocking the design:

- Deploy sequencing for the completed rename: healthchecks slug, secrets on the new Worker, custom
  domain, deleting the old Worker. **The budget is not currently being double-spent** — the rename
  is code-only and unlaunched, so `cheap-flights-tracker` is still the sole live Worker. Double
  spending only begins if the new Worker is deployed before the old one is deleted.
- Whether advertising needs a landing page around the subscribe form, or the form alone is the
  destination.
- Whether to move to a single paid SerpApi plan now or at first paying subscriber.
- Whether a staging Worker and non-production D1 should exist before any of this is built; there
  is none today, so end-to-end verification currently means deploying to production.
