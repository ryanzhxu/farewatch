# Flight alert upgrades — design (v2, superseded v1 after the budget crunch)

## Intent / why

The user caught a genuinely bizarre fare once before (a ~$330 CAD YVR-HKG
round trip via PEK, almost certainly a Chinese-carrier fare-filing anomaly,
not a scheduled sale). This adds a job watching for that to recur, and uses
the occasion to simplify the app's data-provider story and make alert
emails worth reading. Revision 1 of this doc assumed both existing
providers stayed and called ~844 SerpApi+Ignav requests/day; the user then
asked to run the whole app at genuine **$0/month forever** instead, which
rewrites almost everything below.

## Goals

1. **SerpApi only — Ignav is dropped entirely.** SerpApi's free tier (250
   searches/month) is a real, recurring monthly allowance; Ignav's "free"
   tier is a one-time 1,000-request trial credit that never resets, so it
   could never satisfy "free and kept running for long." Dropping Ignav
   also removes the whole currency-conversion problem: SerpApi already
   forces CAD on every request, so there's no other currency in the
   picture anymore. **This also removes `src/providers/ignav.ts` as a
   runtime dependency** (leave the file; just stop calling it).
2. **Hard cap: 7 SerpApi calls/day, enforced in code**, not just assumed.
   7×31 = 217, safely under the 250/month free-tier ceiling (an 8/day
   average would be 248/month — too tight a margin for a 31-day month).
3. New job watching YVR↔HKG round trips, any airline/routing, crawling
   day-by-day through the window from today through 2027-01-31.
4. `cxWatch` is **paused** — the 7-call budget is fully spent by the HKG
   job (2/day) and the weekend-job rotation (5/day) below; there's no
   slice left for it. Leave its `/run/cx-watch` endpoint in place (so it
   can still be triggered by hand later, consuming from the same shared
   daily counter) and remove it from the scheduled handler — but **do
   edit `cxWatch.ts` itself to drop its `searchIgnav` call/import**, so
   that a manual trigger doesn't contradict goal 1's "Ignav dropped
   entirely." "Leave its code in place" means "keep the job available,"
   not "leave Ignav wired into it."
5. Both existing weekend jobs (`longWeekendScanner`, `weekendTripScanner`)
   get trimmed and merged into one shared rotation pool, since 5 calls/day
   can't cover either job's full destination list daily.
6. Redesign the alert email using the user's chosen direction — the
   "clean editorial" mockup (cream background, serif headline, small
   dotted route line, understated badge, prose explanation, black CTA) —
   applied consistently to every job that still sends alerts.
7. Alerts go to `ryan.xu282@gmail.com` (already changed in `config.ts`).
8. Spread the 7 daily calls across 7 separate cron fires (1 call each)
   instead of 1-2 big batches, since SerpApi's rate limit (50/hr even on
   the free tier) is nowhere near binding at this volume — the only real
   ceiling is the daily count, so finer time-spread is free and helps
   catch a short-lived HKG fare.

## Non-goals / anti-goals

- **Not** adding Flair Airlines as a provider — its real API
  (`flights.flyflair.com/api/flair-flights/available-flights`, found via a
  user-captured HAR) is a clean first-party JSON endpoint, but a direct
  unauthenticated request returns `403 Attention Required! | Cloudflare` —
  it's behind Cloudflare bot management tied to a browser's `cf_clearance`
  cookie. Not worth building/paying for a bypass. (Also moot now that
  SerpApi/Google Flights already surfaces Flair fares when competitive.)
- **Not** locking the new HKG job to specific flight numbers or one
  airline, unlike `cxWatch`. Never got confirmed flight numbers for the
  original fare. Any routing, any carrier.
- **Not** building live currency conversion — moot now that Ignav (the
  only non-CAD-guaranteed source) is gone.
- **Not** keeping `cxWatch`, `longWeekendScanner`, or `weekendTripScanner`
  running at their current daily/full-list scope — the 7-call budget
  forces real cuts, detailed below. This is accepted, not a bug to design
  around.

## Constraints

- SerpApi free tier: 250 searches/month, 50 requests/hour. At 7/day the
  hourly limit is irrelevant; the monthly count is the only real ceiling,
  and it must be enforced in code (a quota that's merely "assumed" isn't
  a hard cap).
- This directory isn't a git repo, so this doc isn't committed — saved at
  the conventional path for reference only.
- Cloudflare Workers cron triggers are stateless between invocations —
  anything that needs to persist across runs (the daily call counter, the
  rotation cursors) must live in D1.

## Decisions made with the user (settled, don't re-derive)

- Ignav dropped entirely; SerpApi-only. (*"let's go with serpapi"*)
- **Hard 7-calls/day cap**, explicitly chosen as a hard limit, not a
  target. (*"max 7 calls per day - hard limit"*)
- `cxWatch` paused — confirmed by the budget math itself (2+5=7 leaves
  nothing), user agreed to "forget about cxwatch right now."
- HKG job gets **2 calls/day**; the combined long-weekend +
  weekend-trip rotation gets **5 calls/day**. (user's split)
- Both weekend jobs' candidate lists get shrunk (user: *"shrink the
  candidate lists"*), specifically:
  - `longWeekendScanner`: `trackNextN` 3 → **1** (just the next upcoming
    long weekend). Destination list (7: YYZ, YUL, YHZ, LAS, LAX, SFO,
    PHX) unchanged.
  - `weekendTripScanner`: destinations trimmed to the **9 "new city"
    (`visited: false`) destinations only** — PHX, BOS, ORD, DCA, PHL,
    IAH, MSY, ATL, DTW — dropping the 6 already-visited ones (LAS, LAX,
    SFO, YYZ, YUL, YHZ). `weekendsAhead` 4 → **1**.
  - Combined pool size: 7 (long-weekend) + 10 (weekend-trip: 1 nearby
    dest. PHX ×2 date-variants + 8 far dests ×1) = **17 combos**, cycled
    5/day ≈ full rotation every ~3.5 days. User confirmed this trim
    ("that matches").
  - **Fixed during review:** PHX's two date-variants (Friday-departure
    and Saturday-departure) must be **two fully independent pool
    entries**, each processed on its own tick with its own dedupe key
    (tagged by variant, e.g. `weekend_trip:PHX:fri:...` vs.
    `weekend_trip:PHX:sat:...`). Today's `weekendTripScanner` pools both
    variants together in one run and alerts once on the single cheapest
    across both — that only works because both searches happen in the
    same invocation. Under "one combo = one call = one tick," there's no
    shared invocation to pool them in, so bundling both into one pool
    entry would mean one tick costs 2 calls, breaking the 5/day
    accounting and the clean 1-call-per-cron-fire design everything else
    depends on. Splitting them is a minor behavior change (two
    independent alert opportunities for PHX per weekend instead of one
    combined decision) — acceptable; not worth the complexity of
    buffering partial results to preserve the old combined behavior.
- Email design: **Option C, "clean editorial"** — cream background,
  Georgia serif headline, small dotted "YVR ⋯✈⋯ HKG" route line,
  understated outlined badge, prose explanation, black CTA button.
  (Options A "bold price hero" and B "data comparison" were shown
  side-by-side and not chosen.)
- Cron: **maximum spread the budget allows** — 7 fires/day (not 1, not
  4), 1 SerpApi call per fire. (user: *"the maximum we could do before
  hitting rate limits"* — clarified in-conversation that rate limits
  aren't actually binding at this volume; the real constraint is just the
  7/day count, so finest-grained spread is free.)
- Alert recipient already changed to `ryan.xu282@gmail.com` in
  `config.ts` (not yet deployed).

## Addendum: report every completed search, not just deals

User, after approving the rest of this doc: "report me an email
everytime a search is completed." Today (and in every section above),
an email only goes out when a job's trigger condition is met — a
realistic deal. This changes that: **every one of the 7 daily ticks
sends exactly one email**, whether or not it qualified as a deal.

- One email per tick, not two — on a tick where the deal condition *does*
  fire, send the existing deal-styled email (Option C, with price/badge/
  CTA) rather than a separate "search completed" email plus a separate
  deal email.
- On a tick where nothing qualifies, send a shorter recap in the same
  visual language (cream background, serif headline) minus the price
  badge/CTA — something like "Checked YVR→HKG for Dec 4-18: cheapest
  found was $912 CAD (via SerpApi) — no alert-worthy deal this time."
- This means **7 emails/day indefinitely** once deployed. Flagged to the
  user as a real inbox-volume tradeoff; they chose to proceed as
  literally requested, with the option to dial back to deals-only later.
- Implementation: both job types (`hkgWatch`, the weekend rotation) need
  to send their report unconditionally at the end of each tick, instead
  of the current "only call `sendAlert` inside the `if` that passed the
  deal check" structure. The `alreadyAlerted`/`recordAlert` dedupe logic
  still applies *only* to the deal path (so a real deal that persists
  across multiple ticks doesn't re-alert as a "new" deal every time) —
  the no-deal recap path has nothing to dedupe, it's just a status report
  and goes out every time regardless.

## What's left to the builder

- Exact D1 schema for the call-counter and rotation-cursor tables.
- Exact cron-hour-to-slot mapping (proposed below, open to adjustment).
- Email template's exact HTML/CSS (already prototyped in the deleted
  mockup files; rebuild inline in `src/lib/email.ts`).
- Whether `cxWatch`'s manual `/run/cx-watch` trigger should also respect
  the shared daily counter (proposed: yes, it draws from the same
  SerpApi account, so it must).

## Proposed implementation

### 1. Daily call-budget enforcement (`src/lib/quota.ts` + new D1 table)

```sql
CREATE TABLE IF NOT EXISTS call_budget (
  day TEXT PRIMARY KEY,       -- 'YYYY-MM-DD', UTC
  calls_used INTEGER NOT NULL DEFAULT 0
);
```

```ts
export async function tryReserveCall(env: Env): Promise<boolean> {
  const day = new Date().toISOString().slice(0, 10);
  // INSERT OR IGNORE then conditional UPDATE, atomic enough for this volume.
  await env.DB.prepare(`INSERT OR IGNORE INTO call_budget (day, calls_used) VALUES (?, 0)`).bind(day).run();
  const result = await env.DB.prepare(
    `UPDATE call_budget SET calls_used = calls_used + 1 WHERE day = ? AND calls_used < 7`
  ).bind(day).run();
  return result.meta.changes > 0; // true = reserved, false = budget exhausted for today
}
```

Every call site that would invoke `searchSerpApi` calls `tryReserveCall`
first; if it returns `false`, skip the search entirely (log and exit).
Reserve **before** calling (not after success) so a request that errors
out mid-flight still counts — conservative, never risks exceeding the
real SerpApi-side quota even under failure.

### 2. Rotation cursors (new D1 table)

```sql
CREATE TABLE IF NOT EXISTS rotation_cursor (
  job_type TEXT PRIMARY KEY,  -- 'hkg_watch' | 'weekend_rotation'
  position INTEGER NOT NULL DEFAULT 0
);
```

- `hkg_watch`: `position` = days since a fixed anchor (today, at first
  deploy), **modulo the window length** (anchor `2026-10-13` to
  `lastOutboundDate` `2027-01-17` is 97 candidate dates). Each HKG-slot
  tick checks `dateOut = anchor + (position % 97)`, `dateIn = dateOut +
  14` (fixed 14-day trip length), then increments `position` by 1 —
  **wrapping back to the start of the window once a full pass
  completes**, rather than stopping. At 2 ticks/day a full pass takes
  ~49 days (~early Dec 2026), so each candidate date gets re-checked
  roughly twice over the life of the window (through Jan 31). This was a
  deliberate fix during review: a "stop after one pass" design would
  leave ~2 months of the window with zero HKG coverage, which
  contradicts the job's own purpose (watching for a *recurring* anomaly,
  not a single one-time sweep).
- `weekend_rotation`: `position` indexes into the combined 17-item pool
  (7 long-weekend combos + 10 weekend-trip combos, computed fresh each
  tick from the *current* upcoming weekend/long-weekend — the list
  content shifts forward in time even though its length stays 17).
  Increments by 1 each weekend-slot tick, wrapping `% 17`.

### 3. Cron: 7 fires/day, 1 call each

`wrangler.jsonc`:

```jsonc
"triggers": { "crons": ["0 0,3,7,10,14,17,21 * * *"] }
```

`src/index.ts`'s `scheduled` handler reads the UTC hour off
`controller.scheduledTime` and maps it to a slot:

```ts
const slot: Record<number, "hkg" | "weekend"> = {
  0: "weekend", 3: "weekend", 7: "weekend", 10: "weekend", 14: "weekend",
  17: "hkg", 21: "hkg",
};
```

**Why 17 and 21 UTC for the two HKG slots:** research into mistake-fare
correction windows pointed at overnight Beijing time (~00:00-08:00
Beijing = 16:00-00:00 UTC) as when fares survive longest before a
carrier's revenue-management system corrects them. 17:00 and 21:00 UTC
both sit inside that window — concentrating both HKG checks there
trades "spread evenly across the day" for "spread across the window
that actually matters," which seems like the better trade given there
are only 2 checks to place. Adjust if that reasoning doesn't hold up.

Each fire: look up the slot, call `tryReserveCall`; if it returns
`false`, log and exit (shouldn't happen given the schedule is designed
to exactly use 7/day, but protects against any drift). Run exactly one
unit of the matched job (one HKG date-check, or one weekend-rotation
combo-check), using the cursor tables above.

### 4. hkgWatch job (`src/jobs/hkgWatch.ts`)

```ts
export const HKG_WATCH = {
  origin: "YVR",
  destination: "HKG",
  anchorDate: "2026-10-13",   // first-deploy date; cursor counts days from here
  lastOutboundDate: "2027-01-17", // dateIn = dateOut+14 must stay <= 2027-01-31
  tripLengthDays: 14,
};
```

No flight-number/airline filtering — every SerpApi offer for that date
pair is a candidate. Log every offer to `price_checks` (`job_type:
"hkg_watch"`). Alert if the cheapest offer's price (already CAD, SerpApi
forces it) is `<= ALERTS.maxAlertPriceCad` (see #6) — no rolling-median
check needed, $400 to HKG is already an extreme outlier on its own.

### 5. Weekend rotation (merge `longWeekendScanner` + `weekendTripScanner`)

Keep the two jobs' existing trigger logic (median-drop % for
long-weekend; budget-cap-or-median-drop for weekend-trip) and existing
config shapes, just:
- Apply the trims from the Decisions section above
  (`trackNextN: 1`, `weekendsAhead: 1`, trimmed destination lists).
- Replace the "loop every destination every run" structure with "compute
  the current 17-item combo list fresh each tick, index into it with
  `rotation_cursor`'s `weekend_rotation.position`, process just that one
  combo, increment, wrap `% 17`."
- Both jobs drop their `searchIgnav` call entirely — SerpApi only.

### 6. Global $400 ceiling

Add `ALERTS.maxAlertPriceCad = 400`. Applied as an added gate in every
job alongside its existing trigger logic:
- `hkgWatch`: price <= $400 is the *only* gate.
- `longWeekendScanner`: median-drop-% met AND price <= $400 (new — it
  had no absolute cap before).
- `weekendTripScanner`: (its own $350 cap OR median-drop-% met) AND
  price <= $400 (redundant with its own cap today, harmless to keep for
  consistency).

### 7. Email redesign (`src/lib/email.ts`)

Replace the inline `<ul>` HTML built separately in each job with one
shared template function implementing the "clean editorial" direction:
cream background (`#f7f4ee`), Georgia serif headline, a small
`ORIGIN ⋯✈⋯ DESTINATION` route line, a big serif price with an
outlined "N% OFF USUAL" badge, a one-line prose explanation, a bordered
depart/return/source detail row, and a black CTA button linking to a
Google Flights search URL for that route/dates. Takes structured fields
(route, dates, price, median if available, source, reason) so every job
produces the same visual shape.

### 8. Schema additions (new migration)

```sql
-- migrations/0002_quota_and_rotation.sql
CREATE TABLE IF NOT EXISTS call_budget (
  day TEXT PRIMARY KEY,
  calls_used INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS rotation_cursor (
  job_type TEXT PRIMARY KEY,
  position INTEGER NOT NULL DEFAULT 0
);
```

## Verification

- `npm run deploy`, then `wrangler d1 migrations apply
  cheap-flights-tracker-db --remote` for the new tables.
- Manually trigger each `/run/*` endpoint once and confirm: a row lands
  in `price_checks`; `call_budget` for today increments by exactly 1 per
  call made; `rotation_cursor` advances correctly and wraps at 17 for
  `weekend_rotation`.
- Force a test alert (temporarily lower `ALERTS.maxAlertPriceCad` or spoof
  a cheap offer) and visually confirm the new email renders correctly in
  Gmail — check both desktop and mobile rendering given the serif
  font/table layout.
- After deploying the new cron, confirm via `wrangler deployments list`
  and watch for fires at the 7 new UTC hours; confirm exactly one
  `call_budget` increment per fire and that the day's total never
  exceeds 7.
- Let a few days pass and confirm `rotation_cursor.weekend_rotation`
  has advanced through multiple destinations (not stuck on one), and that
  `hkg_watch`'s cursor is advancing roughly 2 calendar days/day as
  expected.
