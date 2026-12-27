# farewatch

Cloudflare Worker that watches flight prices via SerpApi's Google Flights data and emails you
(or a friend) when something good shows up. Everything shares one daily SerpApi call budget:
**6 free-tier accounts x 7 calls/day = 42 calls/day total** (`src/config.ts`), enforced by a D1
counter (`src/lib/quota.ts`) — not a soft target, a hard circuit-breaker per account per day.
`reserveSerpApiCall` hands each call to whichever account has spent the **least** today
(`accountsByLeastUsed`). Trying them in fixed order instead drains them unevenly — on any day that
doesn't spend the full budget, the first account absorbs every call and the last never runs —
which burns one account's 250-search *monthly* allowance weeks before the others'. Observed
2026-11-23 before the fix (3 accounts at the time): 250/54/42 used across them, i.e. one dead
account and two idle ones. Three more accounts were added 2026-12-07 for the same reason.

## Watches (the admin-managed system)

Most of what this project watches is now a **`Watch`** — a D1 row, not hardcoded config —
created, edited, paused, and reprioritized through a password-gated admin page rather than by
editing code and redeploying.

- **Admin page**: `https://farewatch.ryanxu.dev` (custom domain) or `<worker>.workers.dev/admin` —
  HTTP Basic Auth against the `ADMIN_PASSWORD` secret (username is ignored, any value works).
- **Data model** (`src/lib/watches.ts`, `migrations/0005_watches.sql`): name, origin, a
  destination that's either a list of specific cities (each with its own "nearby" flag) or a
  country (resolved to a city list via `src/lib/countries.ts`), a depart/return date window, a
  price cap, who the alert email goes to, and a priority weight.
- **Advanced fields** (optional, hidden behind "Advanced" in the form): `requireSaturdayArrival`
  (land Saturday without a Friday hotel night), `medianThresholdPct` (also alert if X% below
  that route's rolling median), and `poolType` (`"priority"` = its own daily-reset progress
  counter, cycling through the whole pool before repeating same-day; `"regular"` = a persistent
  cross-day cursor). Leaving these unset makes it a simple "cheapest offer under the cap" watch.
- **Pool-building and deal detection**: `src/jobs/watchPool.ts` (pure, tested) —
  `buildSimplePool` (plain depart x return x city cross-product) or `buildWeekendPool` (Friday/
  long-weekend enumeration bounded by the watch's own date window, with per-city Friday vs.
  Friday+Saturday variants) depending on whether `poolType` is set, and `isDealHit` (flat cap OR
  median-based OR Google's own "low" price signal).
- **Orchestration** (`src/jobs/watchRunner.ts`): every cron tick, `runWatchesTick` reads every
  `active` watch, splits the 21-calls/day budget across them by weight — **largest-remainder
  allocation, no special carve-out for any watch type; a single active watch always gets the
  full budget regardless of its weight** (`src/lib/watchBudget.ts`). On an actual deal, it spends
  one *extra* SerpApi call (`searchSerpApiReturnLeg`) to resolve the real return-flight times and
  re-validate the price before sending — see "Round-trip search needs two calls" below.
  Steady-state (non-deal) checks are unaffected; the extra call only fires on the rare hit.
- **One search can serve several watches** (`runWatchesTick`, phase 2). A tick runs in two phases:
  phase 1 spends the tick's calls, stepping each watch's cursor past any combo already bought in
  this same tick (`MAX_COVERED_SKIPS`) so no two watches pay for the same search; phase 2 scores
  every watch against the responses its neighbours just paid for (`shareableCombos`), spending no
  further calls. Two watches on different trips that happen to overlap on a route and date — a
  YYZ-only watch and an anywhere-in-Canada watch, say — cost one call between them, and each is
  judged against its own cap and emails its own recipient. **Nothing is read back from
  `price_checks`**: a borrowed response is seconds old, from the same tick, so no stale price ever
  drives a decision. `price_checks` is still written once per *paid* search only, never on the
  shared path, so a borrowed response can't skew the rolling median both watches read from.
  `reportEverySearch` also stays on the paid path — it means "the searches this watch bought",
  and firing it per borrowed result would multiply the owner's inbox by the overlap count.
- **No watch sends an email unless there's an actual deal** — non-deal checks are logged to D1
  (`price_checks`) silently.

## The two jobs that stayed outside the Watch system

| Job | File | Cron-wired? | Paused? |
|---|---|---|---|
| `hkgWatch` | `src/jobs/hkgWatch.ts` | no (manual only) | **yes** (`JOB_PAUSED.hkgWatch`) |
| `cxWatch` | `src/jobs/cxWatch.ts` | no (manual only) | **yes** (`JOB_PAUSED.cxWatch`) |

- **`hkgWatch`** — single-route watcher, YVR-HKG, 14-day trips, cursor-rotated through every
  possible departure date up to `HKG_WATCH.lastOutboundDate`. Deal = flat
  `ALERTS.maxAlertPriceCad` cap, no flight-number matching. Left out of the generic Watch model
  since nothing asked for it to be folded in.
- **`cxWatch`** — exact-itinerary watcher for a specific CX865/CX982 outbound + CX983/CX953/
  CX888 return combo on YVR-CAN, inside two fixed seasonal windows (`CX_WATCH.windows`). Not a
  price-threshold job at all — it alerts on "did any offer contain these specific flight
  numbers," any price. Builds its own inline HTML instead of using `renderAlertEmail`, and is the
  only job that checks `alreadyAlerted` before sending (the generic watch runner just re-sends on
  every qualifying check, relying on D1's `recordAlert` for history, not dedup-before-send).

Both are deliberately left as hardcoded, separate code — their matching models (no price
threshold at all, no D1-backed pool) don't fit the generic Watch shape.

## Email

`src/lib/email.ts` renders a shared HTML template (`renderAlertEmail`) — "clean editorial" style
(cream background, Georgia serif headline, dotted route line). Sender is `ALERTS.fromEmail` in
`src/config.ts`, currently `"Farewatch" <farewatch@send.ryanxu.dev>` — `send.ryanxu.dev` is a
dedicated sending subdomain verified in Resend (DKIM/SPF), deliberately not the root
`ryanxu.dev` domain since that already has its own MX/mail routing. `sendAlert` takes an
optional `to`/`bcc` so a watch can route to someone else's address while still bcc'ing you.

The Depart/Return section shows weekday + date for both legs, plus takeoff/landing clock times
(🛫/🛬) when available. Depart's times come from the outbound leg of the primary search;
Return's times are only populated when the extra `searchSerpApiReturnLeg` call ran — otherwise
that half of the section is just date, no times.

## Public site

`farewatch.ryanxu.dev` (`src/public/subscribePage.ts`) is a public subscribe form: email, route,
a departure window, a trip-length flex, and a price cap. Submissions land in `requests` and need
admin approval before becoming a real `Watch` — there's no instant signup. Validation (window
width, destination count, call-cost ceiling) is shared with the admin surface via
`validateRequestInput` so the public path is never laxer than the one only Ryan uses.

**The homepage ticker** (added 2026-12-15) is two scrolling bands of real fares behind the form,
meant as social proof rather than decoration — every price shown was actually returned by
SerpApi, nothing is fabricated. It draws from two sources, combined in `src/lib/showcaseDeals.ts`:
- `alerts_sent` — every real deal any watch has ever found and emailed, for free (no extra
  SerpApi cost to display history that already exists).
- `showcase_deals` — a manually-seeded set covering the world's 20 busiest routes (by OAG 2026
  seat-capacity data; see `src/lib/showcaseRoutes.ts` for the list and source). Seeding is
  **never cron-wired** — same reasoning as `cxWatch`/`hkgWatch` below: it spends from the same
  shared SerpApi budget a real watch would otherwise use, so it only runs when triggered by hand:
  `/run/showcase-seed?token=<RUN_TOKEN>` (`src/jobs/showcaseSeed.ts`). Costs up to ~20 calls per
  run (one per route; stops early if the budget runs out mid-sweep). Re-running it replaces each
  route's row in place rather than accumulating duplicates.

**Installable on both hosts, with separate identities.** The public site and the admin page
(below) are each their own installable PWA — separate manifest, icons, and home-screen label, so
the two apps don't look or read the same on a phone's home screen: public is mint background /
navy "farewatch" wordmark / labelled "Farewatch"; admin is navy background / mint wordmark /
labelled "Admin". Shared plumbing (icon decoding, the no-op service worker) lives in
`src/lib/pwaAssets.ts`; each surface's own manifest and icon bytes live in `src/public/pwa.ts` and
`src/admin/pwa.ts` respectively. iOS caches a home-screen icon/label at install time and does not
refresh it later — an already-installed icon needs to be removed and re-added to pick up a change.

## Round-trip search needs two calls

Confirmed via SerpApi's own docs: a round-trip `google_flights` search (`type=1`, both
`outbound_date` and `return_date` set) only returns **outbound-leg options** in its first
response. Getting the actual return flight (its real times, and the fully resolved total price
for that specific outbound+return pairing) requires a second call passing back the
`departure_token` from the chosen outbound offer (`searchSerpApiReturnLeg` in
`src/providers/serpapi.ts`). `searchWithRetry` in `src/lib/quota.ts` takes an optional search
function so the same account-fallback logic covers both call shapes.

### A note on names

The app is **Farewatch**. Two older names survive, neither ever shown to
anyone:

- **`cheap-flights-tracker-db`** — the D1 database. Cloudflare cannot rename a
  D1 database in place; changing it means creating a new one and migrating
  every row, for no user-visible gain.
- **Dated files under `docs/`** — design records describing what was true on
  the date in their filename. Rewriting them to say "farewatch" would make the
  record lie about when the rename happened.

The GitHub repository is `ryanzhxu/farewatch`. It was renamed from
`cheap-flights-tracker` on 2026-12-06; GitHub redirects the old URL, so any
clone with the old remote keeps working, but `git remote set-url` is the
tidier fix.

## Setup

```bash
npm install
wrangler login                                   # if not already authenticated
wrangler d1 create cheap-flights-tracker-db       # copy the database_id into wrangler.jsonc
wrangler d1 migrations apply cheap-flights-tracker-db --remote

wrangler secret put SERPAPI_KEY                   # 3 separate free-tier SerpApi accounts
wrangler secret put SERPAPI_KEY_2
wrangler secret put SERPAPI_KEY_3
wrangler secret put RESEND_API_KEY
wrangler secret put RUN_TOKEN                     # any random string you choose, protects /run/* endpoints
wrangler secret put ADMIN_PASSWORD                # protects /admin* (HTTP Basic Auth, any username)

npm run deploy
```

For local testing with real secrets (without touching the deployed Worker or its D1 data —
`wrangler dev` uses an isolated local D1 copy automatically), create a gitignored `.dev.vars`
with the same keys and run `npm run dev`.

Manual test triggers (replace `<token>` with whatever you set for `RUN_TOKEN`):

```
https://farewatch.<your-account>.workers.dev/run/cx-watch?token=<token>
https://farewatch.<your-account>.workers.dev/run/hkg-watch?token=<token>
https://farewatch.<your-account>.workers.dev/run/test-email?token=<token>
```

`/run/test-email` sends a fabricated "deal found" sample to your own inbox only — no SerpApi
calls, doesn't touch any real watch's state or any friend's inbox. Useful for previewing
template changes before deploying.

The cron trigger (`wrangler.jsonc` -> `triggers.crons`) fires 7x/day
(`0 0,3,7,10,14,17,21 * * *` UTC) and calls `runWatchesTick` — every active watch's share of the
tick, per its weight.

## Known gaps / things to verify before trusting this fully

- **Ignav is vestigial.** `src/providers/ignav.ts`, `IGNAV_API_KEY` in `src/env.ts`, and the
  `"ignav"` literal in `FlightOffer.source` (`src/types.ts`) are all unused dead code left over
  from before this project went SerpApi-only. Not deleted since nothing asked for that cleanup yet.
- **`cxWatch` and `hkgWatch` are not wired into the cron** — they only run via their manual
  `/run/*` endpoints, regardless of their `JOB_PAUSED` flags.
- **Fixed-date BC holidays** (New Year's, Canada Day, Remembrance Day, Christmas, Boxing Day)
  aren't shifted to an "observed" weekday when they fall on a weekend — they're only treated as
  long weekends when the actual date lands on a Monday or Friday. Good enough for this use case
  since most real long weekends in BC come from the Monday-holiday pattern anyway.
- **No dashboard beyond the admin page's budget-split table** — the data in `price_checks` is
  there if/when you want to add a calendar-heatmap view on top.
- **`offers.reduce((a, b) => a.price < b.price ? a : b)` can pick an unpriced offer.** SerpApi can
  return a flight group with no resolved `price` at all; `undefined < n` is always `false`, so a
  plain reduce can keep that offer as "cheapest" if it comes first. Confirmed live 2026-12-15 —
  crashed `showcaseSeed.ts` with a D1 bind on `undefined`, fixed there by filtering to
  `Number.isFinite(o.price)` first. `watchRunner.ts`'s `evaluateForWatch` uses the same
  unfiltered reduce on real subscriber searches and hasn't hit this yet, but the same fix likely
  belongs there too.
