# cheap-flights-tracker

Cloudflare Worker that watches flight prices via SerpApi's Google Flights data and emails you
(or a friend) when something good shows up. Everything shares one daily SerpApi call budget:
**3 free-tier accounts x 7 calls/day = 21 calls/day total**, enforced by a D1 counter
(`src/lib/quota.ts`) — not a soft target, a hard circuit-breaker per account per day.

## Jobs

| Job | File | Cron-wired? | Paused? |
|---|---|---|---|
| `weekendRotation` | `src/jobs/weekendRotation.ts` | yes | **yes** (`JOB_PAUSED.weekendRotation`) |
| `friendWatch` | `src/jobs/friendWatch.ts` | yes | **yes** (`JOB_PAUSED.friendWatch`) |
| `hkgWatch` | `src/jobs/hkgWatch.ts` | no (manual only) | **yes** (`JOB_PAUSED.hkgWatch`) |
| `cxWatch` | `src/jobs/cxWatch.ts` | no (manual only) | **yes** (`JOB_PAUSED.cxWatch`) |

As of this writing every job is paused — the cron still fires, but each job's own `JOB_PAUSED`
check returns immediately before touching the SerpApi budget, D1, or sending any email. Flip
the relevant flag in `src/config.ts` to bring one back.

1. **`weekendRotation`** — your own weekend-trip watcher. Two pools: a "priority" pool (every
   upcoming long weekend x every long-weekend destination, checked every single tick, no
   rotation) and a "regular" pool (ordinary Friday-Sunday weekends x a destination list, too
   big to check all at once, so a cursor persisted in D1 rotates through it). Nearby
   destinations (LAS/LAX/SFO) get an extra "depart Saturday morning instead of Friday evening"
   candidate. Offers are filtered to ones that land Saturday without needing a Friday hotel
   night (`classifyOffersForLogging`). Deal = flat budget cap, OR X% below that route's rolling
   median price, OR Google's own "low" price signal. Tunable in `LONG_WEEKEND_SCAN` /
   `WEEKEND_TRIP_SCAN` in `src/config.ts`.

2. **`friendWatch`** — custom one-off searches for friends, each alerting to their own email
   (bcc'd to you) instead of your own inbox. A list (`FRIEND_WATCHES` in `src/config.ts`) of
   `{email, origin, destination, departRange, returnRange, maxPriceCad}`; the pool is every
   depart-date x return-date combination across every entry, cursor-rotated. Deal = flat price
   cap, no rolling median. Runs first in the cron tick (claims its calls before
   `weekendRotation`) — see `FRIEND_WATCH_CALLS_PER_TICK` / `WEEKEND_ROTATION_CALLS_PER_TICK`
   for how the shared 21/day budget is currently split. On an actual deal, it spends one
   *extra* SerpApi call (`searchSerpApiReturnLeg`) to resolve the real return-flight times and
   re-validate the price — see "Round-trip search needs two calls" below. Steady-state
   (non-deal) checks are unaffected; the extra call only fires on the rare hit.

3. **`hkgWatch`** — single-route watcher, YVR-HKG, 14-day trips, cursor-rotated through every
   possible departure date up to `HKG_WATCH.lastOutboundDate`. Deal = flat
   `ALERTS.maxAlertPriceCad` cap, no flight-number matching.

4. **`cxWatch`** — exact-itinerary watcher for a specific CX865/CX982 outbound + CX983/CX953/
   CX888 return combo on YVR-CAN, inside two fixed seasonal windows (`CX_WATCH.windows`). Not a
   price-threshold job at all — it alerts on "did any offer contain these specific flight
   numbers," any price. The only job that still builds its own inline HTML instead of using
   `renderAlertEmail`, and the only one that checks `alreadyAlerted` before sending (the others
   just re-send on every qualifying check, relying on D1's `recordAlert` for history, not
   dedup-before-send).

Every job logs every price it checks to D1 (`price_checks`), so `weekendRotation`'s rolling
median improves over time per route. **No job sends an email unless there's an actual deal** —
non-deal checks are logged silently, nothing is ever sent to any inbox just to report "checked,
nothing found."

## Email

`src/lib/email.ts` renders a shared HTML template (`renderAlertEmail`) used by
`weekendRotation`, `hkgWatch`, and `friendWatch` — "clean editorial" style (cream background,
Georgia serif headline, dotted route line). Sender is `ALERTS.fromEmail` in `src/config.ts`,
currently `"FareWatcher" <deals@send.ryanxu.dev>` — `send.ryanxu.dev` is a dedicated sending
subdomain verified in Resend (DKIM/SPF), deliberately not the root `ryanxu.dev` domain since
that already has its own MX/mail routing. `sendAlert` takes an optional `to`/`bcc` so
`friendWatch` can route to a friend's address while still bcc'ing you.

The Depart/Return section shows weekday + date for both legs, plus takeoff/landing clock times
(🛫/🛬) when available. Depart's times come from the outbound leg of the primary search;
Return's times are only populated when a caller spent the extra `searchSerpApiReturnLeg` call
(see `friendWatch` above) — otherwise that half of the section is just date, no times.

## Round-trip search needs two calls

Confirmed via SerpApi's own docs: a round-trip `google_flights` search (`type=1`, both
`outbound_date` and `return_date` set) only returns **outbound-leg options** in its first
response. Getting the actual return flight (its real times, and the fully resolved total price
for that specific outbound+return pairing) requires a second call passing back the
`departure_token` from the chosen outbound offer (`searchSerpApiReturnLeg` in
`src/providers/serpapi.ts`). `searchWithRetry` in `src/lib/quota.ts` takes an optional search
function so the same account-fallback logic covers both call shapes.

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

npm run deploy
```

For local testing with real secrets (without touching the deployed Worker or its D1 data —
`wrangler dev` uses an isolated local D1 copy automatically), create a gitignored `.dev.vars`
with the same keys and run `npm run dev`.

Manual test triggers (replace `<token>` with whatever you set for `RUN_TOKEN`):

```
https://cheap-flights-tracker.<your-account>.workers.dev/run/cx-watch?token=<token>
https://cheap-flights-tracker.<your-account>.workers.dev/run/hkg-watch?token=<token>
https://cheap-flights-tracker.<your-account>.workers.dev/run/weekend-rotation?token=<token>
https://cheap-flights-tracker.<your-account>.workers.dev/run/friend-watch?token=<token>
https://cheap-flights-tracker.<your-account>.workers.dev/run/test-email?token=<token>
```

`/run/test-email` sends a fabricated "deal found" sample to your own inbox only — no SerpApi
calls, doesn't touch any real job's state or any friend's inbox. Useful for previewing template
changes before deploying.

The cron trigger (`wrangler.jsonc` -> `triggers.crons`) fires 7x/day
(`0 0,3,7,10,14,17,21 * * *` UTC). Each tick: `friendWatch` runs first and claims its calls from
the shared budget, then `weekendRotation` takes whatever's left.

## Known gaps / things to verify before trusting this fully

- **Ignav is vestigial.** `src/providers/ignav.ts`, `IGNAV_API_KEY` in `src/env.ts`, and the
  `"ignav"` literal in `FlightOffer.source` (`src/types.ts`) are all unused dead code left over
  from before this project went SerpApi-only (3 free accounts, 21 calls/day). Not deleted since
  nothing asked for that cleanup yet.
- **`cxWatch` and `hkgWatch` are not wired into the cron** — they only run via their manual
  `/run/*` endpoints, regardless of their `JOB_PAUSED` flags.
- **Fixed-date BC holidays** (New Year's, Canada Day, Remembrance Day, Christmas, Boxing Day)
  aren't shifted to an "observed" weekday when they fall on a weekend — they're only treated as
  long weekends when the actual date lands on a Monday or Friday. Good enough for this use case
  since most real long weekends in BC come from the Monday-holiday pattern anyway.
- **No dashboard** — this is backend/cron only. The data in `price_checks` is there if/when you
  want to add a calendar-heatmap view on top.
