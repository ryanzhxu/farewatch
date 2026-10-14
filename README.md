# cheap-flights-tracker

Cloudflare Worker that watches two things and emails you when something good shows up:

1. **CX watch** (`src/jobs/cxWatch.ts`) — sweeps a handful of candidate dates inside your two
   recurring windows (late Sep-early Oct outbound, and early-mid Feb outbound, each with a
   ~3-week trip length) for YVR-CAN, and alerts when CX865/CX982 shows up at a price, using
   both SerpApi (Google Flights data) and Ignav as cross-checked sources.
2. **Long-weekend scanner** (`src/jobs/longWeekendScanner.ts`) — computes the next 3 upcoming
   BC long weekends, derives the "fly out the evening before, back the night before the next
   workday" date pair, and checks a list of Canada/US destinations via Ignav, alerting when a
   fare is 30%+ below that route's own rolling median price.
3. **Weekend trip scanner** (`src/jobs/weekendTripScanner.ts`) — scans the next few plain
   (no-leave) Friday-to-Sunday weekends against 18 Canada/US destinations, requiring each
   candidate to land Saturday without a Friday hotel night: either a Friday departure that
   arrives Saturday (red-eye / long-layover multi-stop -- works for far destinations via
   time-zone gain), or a Saturday departure before 8am local (the nearby-destination
   fallback, since a same-day short-haul flight lands the same evening regardless of when
   it leaves). Alerts when a qualifying fare is under the configured budget cap (`$350`
   CAD by default) or 30%+ below that route's rolling median, and tags destinations not
   yet visited as "new city!" in the alert. Tunable in `WEEKEND_TRIP_SCAN` in
   `src/config.ts` -- destinations, budget cap, deal threshold, and how many weekends
   ahead to scan (kept small by default since nearby destinations cost 2 searches per
   provider per weekend; see the comment on `weekendsAhead` for the call-volume math).

Both jobs log every price they see to D1 (`price_checks`), so the rolling-median baseline
improves over time and you get a price history per route.

Tunable knobs live in `src/config.ts` — window dates, trip length, candidate date count,
destination list, and the deal threshold.

## Setup

```bash
npm install
wrangler login                                   # if not already authenticated
wrangler d1 create cheap-flights-tracker-db       # copy the database_id into wrangler.jsonc
wrangler d1 migrations apply cheap-flights-tracker-db --remote

wrangler secret put SERPAPI_KEY
wrangler secret put IGNAV_API_KEY
wrangler secret put RESEND_API_KEY
wrangler secret put RUN_TOKEN                     # any random string you choose, protects /run/* endpoints

npm run deploy
```

Manual test triggers (replace `<token>` with whatever you set for `RUN_TOKEN`):

```
https://cheap-flights-tracker.<your-account>.workers.dev/run/cx-watch?token=<token>
https://cheap-flights-tracker.<your-account>.workers.dev/run/long-weekend?token=<token>
https://cheap-flights-tracker.<your-account>.workers.dev/run/weekend-trip?token=<token>
```

The cron trigger (`wrangler.jsonc` -> `triggers.crons`) runs both jobs daily at 13:00 UTC
(~6am Pacific). The CX job is a no-op cost-wise outside your two windows since the candidate
dates it generates will all be in the past.

## Known gaps / things to verify before trusting this fully

- **Ignav's request/response shape in `src/providers/ignav.ts` is a best-effort guess** —
  Ignav launched after Amadeus's self-service shutdown and I don't have confirmed API docs for
  it. Check their actual reference once you have a key and adjust field names if they differ.
- **SerpApi's Google Flights engine** is well-documented and should work as-is, but double
  check the `best_flights`/`other_flights` response shape still matches if SerpApi changes it.
- **Fixed-date BC holidays** (New Year's, Canada Day, Remembrance Day, Christmas, Boxing Day)
  aren't shifted to an "observed" weekday when they fall on a weekend — they're only treated as
  long weekends when the actual date lands on a Monday or Friday. Good enough for this use case
  since most real long weekends in BC come from the Monday-holiday pattern anyway.
- **SerpApi's single-call round trip response likely only carries outbound-leg flight numbers** — a
  live test (Oct 2026) showed each `best_flights`/`other_flights` group includes a `departure_token`,
  which is SerpApi's signal that a second call (passing that token) is needed to get matching return-leg
  options. Until that two-step flow is implemented, SerpApi offers won't satisfy the "has both an
  outbound AND a return flight number" check in `cxWatch.ts` — only Ignav offers (which return both legs
  in one call) can trigger a CX-route alert for now. Not fixed yet since this project may be superseded
  by watch-targets fed from the Leave & Flight Optimizer planner.
- No dashboard yet — this is backend/cron only. The data in `price_checks` is there if/when you
  want to add a calendar-heatmap view on top.
