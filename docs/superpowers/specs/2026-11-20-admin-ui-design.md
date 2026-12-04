# Admin UI for watch management — design

## Intent / why

Right now, every tuning change to this tracker (new destination, new date
window, new price cap, a new friend's trip, reprioritizing who gets more of
the shared SerpApi budget) requires coming back to a Claude Code session,
hand-editing `src/config.ts`, and redeploying. The user gets travel ideas
and hears about friends' travel dates at random moments and wants to act on
them immediately himself, without that round trip. This adds a password-
gated admin page (served by the same Worker) where he creates, edits,
pauses, and reprioritizes "watches" directly — the existing cron (already
firing 7x/day) picks up whatever's active from the database on its next
tick, no code change or redeploy needed.

## Goals

1. A **Watch** becomes a database row (D1), not a hardcoded TS constant.
   Fields: name, origin airport, destination (either a list of specific
   cities, or a single country — see goal 2), a depart date window, a
   return date window, a price cap (CAD), who the alert email goes to
   (defaults to the user, with him always bcc'd when it's someone else),
   and a priority weight (how much of the shared 21-calls/day SerpApi
   budget it gets relative to other active watches). **The depart/return
   date window applies to every watch, simple or advanced** — including
   weekend-style watches, which today instead rely on a shared global
   `SEARCH_WINDOW_END` constant with no per-job window at all. That global
   constant goes away; a weekend-style watch's own `depart_start`/
   `depart_end` becomes the window it scans for qualifying Fridays/long
   weekends within.
2. **Destination picker**: a toggle between "Cities" (a list of specific
   cities) and "Country" (single value) — picking one swaps the input
   shown, so exactly one of the two is ever filled in (chosen over always-
   showing-both-fields to avoid a "filled in neither/both" validation
   state). Each city in a Cities list carries its own **"nearby" flag** —
   a nearby major city that's also worth visiting as a short weekend trip
   (same idea as today's `LAS`/`LAX`/`SFO` in `WEEKEND_TRIP_SCAN`) — which
   decides whether a same-day Saturday-morning departure candidate gets
   generated alongside the Friday-evening one, for that city specifically.
   A watch's city list can freely mix nearby and far cities; each is
   evaluated on its own. "Anywhere"/whole-continent explore-style search
   is **explicitly out of scope** for this project (see Non-goals) —
   "Country" here still resolves to a concrete list of cities
   server-side, it is not Google Flights' open-ended Explore mode.
3. **`weekendRotation`'s behavior folds into the generic Watch model** as
   optional advanced fields, so it becomes just another kind of watch
   instead of separate hardcoded logic:
   - `requireSaturdayArrival` (bool) — the "land Saturday without a Friday
     hotel night" filter (`classifyOffersForLogging` today).
   - `medianThresholdPct` (nullable number) — "also alert if X% below this
     route's rolling median," on top of the flat price cap.
   - `poolType`: `"priority"` or `"regular"` — this now only controls
     *how the watch tracks its own progress through its candidate pool*
     (see Goal 8/Resolved Decisions below for what changed here), not how
     much budget it gets.
   These fields are optional/advanced and hidden behind a collapsed
   "Advanced (weekend-trip rules)" section in the form — a simple watch
   (what `friendWatch`/`hkgWatch` already are) just leaves them unset and
   gets the plain "cheapest offer under the cap" behavior.
4. **The watch list page** (table layout, chosen over a card grid for
   information density) shows every watch — name, destination, date
   window, price cap, weight, active/paused status, and row actions
   (edit, pause/resume, delete, run-now).
5. **The budget-split view** (plain numeric table, chosen over proportional
   bars) shows, for every *active* watch: its weight, its resulting
   calls/day share, and an estimated days-to-first-full-sweep — so a weight
   change's real effect is visible before saving, not just an abstract
   number.
6. **Auth**: single-owner. One new secret (`ADMIN_PASSWORD`), HTTP Basic
   Auth gating every `/admin*` route — not the existing `RUN_TOKEN` (that
   stays scoped to the existing `/run/*` manual-trigger endpoints). No
   per-friend login; the user creates and edits watches on a friend's
   behalf, same as he already does for Ruther's.
7. **No new frontend framework or build step.** The admin page is a single
   server-rendered HTML document with vanilla JS, served from a new
   `/admin` route on the same Worker, calling new JSON API routes
   (`/admin/api/watches` etc.) on that same Worker. Consistent with this
   project having zero frontend tooling today and this being a personal
   tool, not a product.
8. The cron tick's orchestration logic is rewritten to read the live list
   of `active = true` watches from D1 each time it fires, and split
   `CALLS_PER_TICK` (3/tick = 21/day, unchanged) across **every active
   watch equally by weight — no special carve-out for any watch type.**
   Today's long-weekend pool is checked in full every tick, un-divided
   against anything else; that guarantee is explicitly dropped. Once this
   ships, a "priority" watch competes for its weighted share exactly like
   a "regular" one — "everything is equal and fair" (the user's words).
   This replaces the current fixed `FRIEND_WATCH_CALLS_PER_TICK` /
   `WEEKEND_ROTATION_CALLS_PER_TICK` constants in `config.ts`.

## Non-goals / anti-goals

- **Not** building "cheapest fare anywhere" / "cheapest fare in a
  continent" open-ended Explore-style search. The user explicitly liked
  this idea but agreed to defer it — SerpApi's support for Google Flights'
  Explore mode (a fundamentally different search shape than the
  point-to-point queries this whole codebase uses today) hasn't been
  verified, and building it now would significantly grow this project's
  scope. A "Country" watch in this design still resolves to a concrete,
  enumerable list of cities, not an unconstrained search.
- **Not** touching `cxWatch` at all. Its matching model (exact CX865/982
  flight-number match, no price threshold, no cursor, its own inline HTML
  email) doesn't fit the generic Watch shape, and the user didn't ask for
  it to be folded in. It stays exactly as hardcoded as it is today, admin
  UI or not.
- **Not** folding in `hkgWatch` either, at least for now — kept aside
  alongside `cxWatch` as hardcoded/separate, since it's already stopped
  (not cron-wired, `JOB_PAUSED.hkgWatch = true`) and there's no pressure
  to migrate it yet. Revisit later if it's ever brought back.
- **Not** multi-tenant. Friends never get their own login or self-serve
  access — this is a single-owner control panel.
- **Not** creating new Cloudflare cron triggers at runtime — the platform
  doesn't support that. The existing fixed `0,3,7,10,14,17,21 * * *` UTC
  cron (`wrangler.jsonc`) is unchanged; only what it *reads and does* each
  time it fires becomes dynamic.
- This would be a failure if it silently let total allocated calls drift
  above `CALLS_PER_TICK` due to rounding (see Constraints) — the hard
  21/day ceiling that `reserveSerpApiCall`'s D1 counter already enforces
  must stay the real backstop regardless of what the weight math intends.

## Constraints

- The D1-enforced 21-calls/day hard cap (`CALLS_PER_ACCOUNT_PER_DAY` x
  `SERPAPI_ACCOUNT_COUNT`, `src/lib/quota.ts`) is unchanged and remains the
  real backstop; the weight-based split is an *intent* on top of it, not a
  replacement for it.
- `CALLS_PER_TICK` (3/tick) is unchanged. Weight only decides how those 3
  calls (and thus the 21/day total) are divided among currently-active
  watches each tick — if there's only one active watch, it gets all 3,
  regardless of its configured weight.
- Rounding: splitting an integer `CALLS_PER_TICK` by weight ratios across N
  watches won't divide evenly in general. The implementer should use a
  largest-remainder-style allocation (give every watch `floor(share)`,
  then hand out the leftover 1-2 calls to whichever watches have the
  largest fractional remainder) so the per-tick total always sums to
  exactly `CALLS_PER_TICK` — never more (budget safety), and watches with
  very small weight still get *something* some ticks rather than always
  rounding to zero.
- Each watch needs its own persisted rotation-cursor position (today's
  `rotation_cursor` table is already keyed by an arbitrary `job_type`
  string — reuse it keyed by the watch's id instead of a fixed job name).
  `poolType: "priority"` watches keep using a daily-reset progress counter
  (today's `priority_progress` table, keyed by watch id instead of a fixed
  name) so their whole pool gets a turn before repeating within a day;
  `"regular"` watches keep the plain persistent modulo cursor. This is
  purely about *candidate selection order* now, not budget — see Goal 8.

## What's decided about the how (builder can rely on these)

- Admin page: new `/admin` GET route serving one HTML file with inline
  vanilla JS; new `/admin/api/watches` (GET list, POST create), `/admin/
  api/watches/:id` (PUT update, DELETE), `/admin/api/watches/:id/pause`,
  `/admin/api/watches/:id/resume`, `/admin/api/watches/:id/run-now` (manual
  trigger for just that watch, still subject to the shared daily budget).
  All gated by HTTP Basic Auth against `env.ADMIN_PASSWORD`.
  **`run-now` processes exactly one combo** (the same single call a normal
  tick would spend on that watch) — never sweeps the watch's whole pool.
  A friend-style watch's pool can be 70+ combos; a "sweep everything on
  click" implementation could burn most of the day's 21-call cap on one
  manual click and starve every other active watch. This is a budget-safety
  default, not a UX preference, so it's decided here rather than left open.
- **Google Price Insights' "low" auto-deal override carries over for
  advanced (pool-type) watches, not for simple ones.** This is the existing
  `weekendRotation.ts` behavior (`finishTick`'s `googleFlagsLow` check)
  being folded in per Goal 3, not a new decision — simple watches
  (`friendWatch`/`hkgWatch`-shaped, no advanced fields set) never had this
  signal and don't gain it now.
- Watch list: HTML table, columns = Name / Destination / Window / Cap /
  Weight / Status / Actions.
- Create/edit form: single scrolling form (no wizard/steps) — Name,
  Origin, Destination (Cities-with-per-city-nearby-flag / Country toggle),
  Depart window, Return window, Price cap, Alert recipient email, Priority
  weight, then a collapsed `<details>` "Advanced (weekend-trip rules)"
  section with the three `weekendRotation`-derived fields from Goal 3.
- Budget-split table: Weight / Calls-per-day / Estimated days-to-first-
  sweep, one row per currently-*active* watch, re-computed on every page
  load from the current active-weight sum (not stored).
- New D1 migration adds a `watches` table (id, name, origin,
  destination_type, destinations [JSON — for `"cities"` type, an array of
  `{code, nearby}`; for `"country"` type, the country value], depart_start,
  depart_end, return_start, return_end, max_price_cad, recipient_email,
  bcc_email, priority_weight, active, require_saturday_arrival,
  median_threshold_pct, pool_type, created_at, updated_at).
- `friendWatch.ts` and `weekendRotation.ts`'s orchestration logic merge
  into one generic "watch runner" that reads a `Watch` row and branches on
  whether its advanced fields are set, replacing both files' current
  hardcoded-config-driven versions. `cxWatch.ts` and `hkgWatch.ts` are
  untouched by this.
- **Migration**: a one-time script converts today's hardcoded config
  (`FRIEND_WATCHES`, `WEEKEND_TRIP_SCAN`, `LONG_WEEKEND_SCAN`) into
  `watches` rows, rather than the user re-entering everything by hand
  through the finished UI.
  - Ruther's watch migrates as **`active = true`**. This needs a real
    callout: as of this doc, `JOB_PAUSED.friendWatch` is still `true` in
    the live code — Ruther has never actually been sent a real alert.
    "Active once migrated" describes the new system's *future* state once
    this project ships; it is a separate question from whether to flip
    `JOB_PAUSED.friendWatch` to `false` in the *current* system before
    then, which the user should answer explicitly rather than have this
    doc assume either way.
  - The weekend-trip/long-weekend watches migrate as **`active = false`**
    (explicit: "fold in weekendRotation... but do not turn on").
- **Deletion**: `FRIEND_WATCHES`, `WEEKEND_TRIP_SCAN`, `LONG_WEEKEND_SCAN`,
  `JOB_PAUSED.friendWatch`/`weekendRotation`, `FRIEND_WATCH_CALLS_PER_TICK`,
  `WEEKEND_ROTATION_CALLS_PER_TICK`, and the old `friendWatch.ts`/
  `weekendRotation.ts` orchestration code get deleted once the D1-backed
  version is confirmed working — not kept around indefinitely, but not
  deleted in the same step as the migration either. ("Delete once
  deprecated.")
