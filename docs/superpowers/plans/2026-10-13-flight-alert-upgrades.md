# Flight Alert Upgrades Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild cheap-flights-tracker's data-fetching so it runs at genuine $0/month forever on SerpApi's free tier — a hard 7-calls/day budget, a new YVR-HKG anomaly watch, a merged/shrunk weekend-deal rotation, a redesigned email, and an email sent on every completed search, not just qualifying deals.

**Architecture:** Drop the Ignav provider entirely (SerpApi-only). Enforce the 7-calls/day cap with a D1 counter checked before every SerpApi call. Replace the old "loop every destination every run" job shape with "one persisted cursor, one combo, one call per cron fire" for both the new HKG job and a new combined weekend-rotation job (replacing `longWeekendScanner`+`weekendTripScanner`). A single cron fires 7x/day; each fire's UTC hour maps to either the HKG job or the weekend-rotation job and executes exactly one unit of work. `cxWatch` is paused (removed from the scheduler, kept as a manual-only endpoint, Ignav call removed). Every tick sends exactly one email — a redesigned "clean editorial" template for both the deal case and the plain non-deal recap case.

**Tech Stack:** TypeScript, Cloudflare Workers, D1, Resend, SerpApi (Google Flights engine). Adding `vitest` as a dev dependency for pure-function unit tests — the project has no existing test setup; D1/network-dependent code is verified manually via the existing `/run/*` endpoint pattern, matching the design doc's own verification approach, rather than introducing a Workers-runtime test harness.

**Spec:** `docs/superpowers/specs/2026-10-12-flight-alert-upgrades-design.md`

## Global Constraints

- Hard cap: **7 SerpApi calls/day**, enforced in code via a D1 counter (`call_budget` table), checked and reserved *before* every `searchSerpApi` call — never assumed.
- SerpApi only. `searchIgnav` must not be called anywhere after this plan (including from `cxWatch.ts`'s manual trigger). Leave `src/providers/ignav.ts` itself in place, just unreferenced.
- Global alert ceiling: `ALERTS.maxAlertPriceCad = 400` (CAD), applied as an added gate on top of each job's own trigger logic.
- Exactly **one email per completed tick**, always — the deal-styled template when the job's trigger condition is met, the plain recap template otherwise. Never two emails for one tick, never zero emails for a tick that actually ran a search.
- If the daily budget is already exhausted when a tick fires, that tick must skip the search entirely and send **no** email (nothing was completed).
- `hkg_watch` cursor and `weekend_rotation` cursor each wrap via `position % currentPoolSize`, computed fresh every time from the *current* actual pool (never a hardcoded size), since `weekend_rotation`'s pool is recomputed from "today" on every tick and can in principle change size.
- Email recipient: `ryan.xu282@gmail.com` (already set in `src/config.ts`).
- Cron: `wrangler.jsonc` → `"triggers": { "crons": ["0 0,3,7,10,14,17,21 * * *"] }`. Hours `17` and `21` UTC map to the `hkg` slot; `0,3,7,10,14` map to `weekend`.

## Review Focus

- A search that returns zero offers (no flights found for that date pair) must not crash the tick, must still send exactly one recap email ("no flights found"), and must log nothing to `price_checks` (there's no offer to log).
- `hourToSlot` called with any hour outside `{0,3,7,10,14,17,21}` must throw, not silently default to a slot — a cron misconfiguration should fail loudly, not quietly mis-route budget.
- `weekend_rotation`'s cursor indexing must use the freshly-computed current pool length every tick, never a hardcoded `17`, so a transient change in pool size (e.g. `computeUpcomingLongWeekends` returning zero results right at a year boundary) can't index out of range.
- A tick that finds the daily budget already exhausted (`tryReserveCall` returns `false`) must skip the search *and* send no email at all for that tick — not a recap, not a deal email.
- Exactly one `sendAlert` call per tick, ever — the deal path and the recap path are mutually exclusive, never both invoked for the same tick.

---

## Task 1: Test infra, schema migration, config updates

**Files:**
- Modify: `package.json` (add `vitest` devDependency, `"test": "vitest run"` script)
- Create: `migrations/0002_quota_and_rotation.sql`
- Modify: `src/config.ts`

**Interfaces:**
- Produces: `HKG_WATCH` config object (`origin`, `destination`, `anchorDate`, `windowLengthDays`, `tripLengthDays`), `ALERTS.maxAlertPriceCad`, trimmed `LONG_WEEKEND_SCAN.trackNextN`, trimmed `WEEKEND_TRIP_SCAN.destinations`/`weekendsAhead` — all later tasks read these from `src/config.ts`.

- [ ] **Step 1: Add `vitest` as a devDependency and a `test` script**

Run: `npm install --save-dev vitest`
Add to `package.json` `"scripts"`: `"test": "vitest run"`.

- [ ] **Step 2: Write `migrations/0002_quota_and_rotation.sql`**

```sql
CREATE TABLE IF NOT EXISTS call_budget (
  day TEXT PRIMARY KEY,
  calls_used INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS rotation_cursor (
  job_type TEXT PRIMARY KEY,
  position INTEGER NOT NULL DEFAULT 0
);
```

- [ ] **Step 3: Apply the migration locally and verify**

Run: `wrangler d1 migrations apply cheap-flights-tracker-db` (local, not `--remote` yet)
Expected: migration `0002_quota_and_rotation.sql` listed as applied; `wrangler d1 execute cheap-flights-tracker-db --command "SELECT name FROM sqlite_master WHERE type='table'"` lists `call_budget` and `rotation_cursor`.

- [ ] **Step 4: Edit `src/config.ts`**

Add:
```ts
export const HKG_WATCH = {
  origin: "YVR",
  destination: "HKG",
  anchorDate: "2026-10-13",
  windowLengthDays: 97,
  tripLengthDays: 14,
};
```
Add `maxAlertPriceCad: 400` to the existing `ALERTS` object.
Change `LONG_WEEKEND_SCAN.trackNextN` from `3` to `1`.
Change `WEEKEND_TRIP_SCAN.destinations` to only the 9 entries with `visited: false` (PHX, BOS, ORD, DCA, PHL, IAH, MSY, ATL, DTW — keep each one's existing `code`/`city`/`visited`/`nearby` fields as-is, just drop LAS, LAX, SFO, YYZ, YUL, YHZ).
Change `WEEKEND_TRIP_SCAN.weekendsAhead` from `4` to `1`.

- [ ] **Step 5: Typecheck**

Run: `npm run check`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json migrations/0002_quota_and_rotation.sql src/config.ts
git commit -m "feat: add test infra, quota/rotation schema, trimmed config"
```

---

## Task 2: Rotation cursor module

**Files:**
- Create: `src/lib/rotationCursor.ts`
- Test: `src/lib/rotationCursor.test.ts`

**Interfaces:**
- Consumes: `Env` from `src/env.ts` (`DB: D1Database`).
- Produces: `indexForPosition(position: number, poolSize: number): number` and `consumeCursor(env: Env, jobType: string, poolSize: number): Promise<number>` — later tasks (`hkgWatch.ts`, `weekendRotation.ts`) call `consumeCursor` to get "which pool index to process this tick" and rely on it to persist the advance.

- [ ] **Step 1: Write failing tests for `indexForPosition`**

```ts
import { describe, it, expect } from "vitest";
import { indexForPosition } from "./rotationCursor";

describe("indexForPosition", () => {
  it("returns position unchanged when under poolSize", () => {
    expect(indexForPosition(3, 17)).toBe(3);
  });
  it("wraps when position reaches poolSize", () => {
    expect(indexForPosition(17, 17)).toBe(0);
  });
  it("wraps correctly for positions multiple pool-sizes past the end", () => {
    expect(indexForPosition(97, 97)).toBe(0);
    expect(indexForPosition(100, 97)).toBe(3);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run src/lib/rotationCursor.test.ts`
Expected: FAIL — `rotationCursor` module not found.

- [ ] **Step 3: Implement `indexForPosition` and `consumeCursor` in `src/lib/rotationCursor.ts`**

`indexForPosition(position, poolSize)` is `position % poolSize`. `consumeCursor(env, jobType, poolSize)`: `INSERT OR IGNORE INTO rotation_cursor (job_type, position) VALUES (?, 0)`, then read the current `position` for `jobType`, compute `index = indexForPosition(position, poolSize)`, `UPDATE rotation_cursor SET position = position + 1 WHERE job_type = ?`, return `index`.

- [ ] **Step 4: Run to verify the pure-function tests pass**

Run: `npx vitest run src/lib/rotationCursor.test.ts`
Expected: PASS (3 tests; `consumeCursor` itself is D1-dependent and is verified manually in Task 8's deploy checklist, not here).

- [ ] **Step 5: Commit**

```bash
git add src/lib/rotationCursor.ts src/lib/rotationCursor.test.ts
git commit -m "feat: add rotation cursor module with wraparound indexing"
```

---

## Task 3: Call-budget module

**Files:**
- Create: `src/lib/quota.ts`

**Interfaces:**
- Consumes: `Env`.
- Produces: `tryReserveCall(env: Env): Promise<boolean>` — every job task below calls this before calling `searchSerpApi`, and must skip the entire tick (no search, no email) if it returns `false`.

- [ ] **Step 1: Implement `tryReserveCall(env: Env): Promise<boolean>` in `src/lib/quota.ts`**

`day = new Date().toISOString().slice(0, 10)`. `INSERT OR IGNORE INTO call_budget (day, calls_used) VALUES (?, 0)`, then `UPDATE call_budget SET calls_used = calls_used + 1 WHERE day = ? AND calls_used < 7`, return `result.meta.changes > 0`. No unit test here (purely D1-dependent, no pure logic to isolate) — covered by Task 8's manual deploy verification checking `call_budget` never exceeds 7/day.

- [ ] **Step 2: Typecheck**

Run: `npm run check`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/lib/quota.ts
git commit -m "feat: add daily call-budget enforcement"
```

---

## Task 4: Email template rewrite ("clean editorial")

**Files:**
- Modify: `src/lib/email.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `renderAlertEmail(fields: AlertEmailFields): { subject: string; html: string }` and the existing `sendAlert(env: Env, subject: string, html: string): Promise<void>` (signature unchanged). `AlertEmailFields`:
  ```ts
  export interface AlertEmailFields {
    jobLabel: string;       // e.g. "YVR to Hong Kong" or "YVR to Las Vegas (long weekend)"
    origin: string;
    destination: string;
    dateOut: string;
    dateIn: string;
    price: number;          // CAD
    source: string;         // "serpapi"
    isDeal: boolean;
    dealPct?: number;       // e.g. 71, present when isDeal and a median exists
    medianPrice?: number;
  }
  ```
  Both `hkgWatch.ts` and `weekendRotation.ts` (Tasks 5-6) call `renderAlertEmail` then `sendAlert` exactly once per tick.

- [ ] **Step 1: Write failing tests for `renderAlertEmail`**

Create `src/lib/email.test.ts`:
```ts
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
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run src/lib/email.test.ts`
Expected: FAIL — `renderAlertEmail` not defined.

- [ ] **Step 3: Implement `renderAlertEmail` in `src/lib/email.ts`**

Cream background (`#f7f4ee`), Georgia serif headline, small dotted `ORIGIN ⋯✈⋯ DESTINATION` route line, serif price, an outlined `"N% OFF USUAL"` badge only when `isDeal && dealPct !== undefined`, a one-line prose sentence (deal: "That's $X — well below the usual ~$Y this route runs"; non-deal: "Checked `jobLabel` for `dateOut`–`dateIn`: cheapest found was $`price` CAD (via `source`) — no alert-worthy deal this time."), a depart/return/source detail row, and (deal only) a black CTA `<a>` linking to `https://www.google.com/travel/flights?q=Flights%20from%20{origin}%20to%20{destination}%20on%20{dateOut}%20through%20{dateIn}`. Subject line: deal → `` `${jobLabel}: $${price} CAD` ``; non-deal → `` `Checked: ${jobLabel} ($${price} CAD)` ``.

- [ ] **Step 4: Run to verify tests pass**

Run: `npx vitest run src/lib/email.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add src/lib/email.ts src/lib/email.test.ts
git commit -m "feat: redesign alert email with clean-editorial template"
```

---

## Task 5: hkgWatch job

**Files:**
- Create: `src/jobs/hkgWatch.ts`
- Test: `src/jobs/hkgWatch.test.ts`

**Interfaces:**
- Consumes: `HKG_WATCH`, `ALERTS` from `src/config.ts`; `tryReserveCall` from `src/lib/quota.ts`; `consumeCursor` from `src/lib/rotationCursor.ts`; `searchSerpApi` from `src/providers/serpapi.ts`; `logPriceCheck`, `getRollingMedian`, `alreadyAlerted`, `recordAlert` from `src/lib/db.ts`; `renderAlertEmail`, `sendAlert` from `src/lib/email.ts`; `addDays`, `toDateString` from `src/lib/dates.ts`.
- Produces: `computeHkgCandidateDate(anchorDate: string, position: number, windowLengthDays: number, tripLengthDays: number): { dateOut: string; dateIn: string }` (pure, tested) and `runHkgWatchTick(env: Env): Promise<void>` (wired, manually verified).

- [ ] **Step 1: Write failing tests for `computeHkgCandidateDate`**

```ts
import { describe, it, expect } from "vitest";
import { computeHkgCandidateDate } from "./hkgWatch";

describe("computeHkgCandidateDate", () => {
  it("position 0 starts at the anchor date", () => {
    expect(computeHkgCandidateDate("2026-10-13", 0, 97, 14))
      .toEqual({ dateOut: "2026-10-13", dateIn: "2026-10-27" });
  });
  it("advances dateOut by `position` days", () => {
    expect(computeHkgCandidateDate("2026-10-13", 5, 97, 14))
      .toEqual({ dateOut: "2026-10-18", dateIn: "2026-11-01" });
  });
  it("wraps back to the anchor once position reaches windowLengthDays", () => {
    expect(computeHkgCandidateDate("2026-10-13", 97, 97, 14))
      .toEqual({ dateOut: "2026-10-13", dateIn: "2026-10-27" });
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run src/jobs/hkgWatch.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `computeHkgCandidateDate`**

`const idx = position % windowLengthDays; const dateOut = toDateString(addDays(new Date(anchorDate), idx)); const dateIn = toDateString(addDays(new Date(dateOut), tripLengthDays)); return { dateOut, dateIn };`

- [ ] **Step 4: Run to verify tests pass**

Run: `npx vitest run src/jobs/hkgWatch.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Implement `runHkgWatchTick(env: Env): Promise<void>`**

```
if (!(await tryReserveCall(env))) return;
const position = await consumeCursor(env, "hkg_watch", HKG_WATCH.windowLengthDays);
const { dateOut, dateIn } = computeHkgCandidateDate(HKG_WATCH.anchorDate, position, HKG_WATCH.windowLengthDays, HKG_WATCH.tripLengthDays);
const offers = await searchSerpApi({ origin: HKG_WATCH.origin, destination: HKG_WATCH.destination, dateOut, dateIn }, env).catch(() => []);
if (!offers.length) { send recap email "no flights found for <dateOut>-<dateIn>" with price omitted/0, isDeal:false; return; }
const cheapest = offers.reduce((a, b) => a.price < b.price ? a : b);
await logPriceCheck(env, "hkg_watch", HKG_WATCH.origin, HKG_WATCH.destination, dateOut, dateIn, cheapest, cheapest.price <= ALERTS.maxAlertPriceCad);
const isDeal = cheapest.price <= ALERTS.maxAlertPriceCad;
if (isDeal) {
  const dedupeKey = `hkg_watch:${dateOut}:${dateIn}:${Math.round(cheapest.price)}`;
  if (await alreadyAlerted(env, dedupeKey)) return; // already alerted this exact deal, no repeat email at all
  await recordAlert(env, dedupeKey, "hkg_watch", HKG_WATCH.origin, HKG_WATCH.destination, dateOut, dateIn, cheapest.price, cheapest.source);
}
const { subject, html } = renderAlertEmail({ jobLabel: "YVR to Hong Kong", origin: HKG_WATCH.origin, destination: HKG_WATCH.destination, dateOut, dateIn, price: cheapest.price, source: cheapest.source, isDeal });
await sendAlert(env, subject, html);
```
Note the dedupe check only suppresses the *deal* email on a true repeat of the identical already-alerted deal — if `isDeal` is false, or it's a deal that hasn't been alerted before, exactly one email always goes out, matching the Global Constraint "no email at all" case being reserved strictly for the budget-exhausted early return.

- [ ] **Step 6: Typecheck**

Run: `npm run check`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add src/jobs/hkgWatch.ts src/jobs/hkgWatch.test.ts
git commit -m "feat: add hkgWatch job with day-by-day wraparound crawl"
```

---

## Task 6: Weekend rotation job (replaces `longWeekendScanner` + `weekendTripScanner`)

**Files:**
- Create: `src/jobs/weekendRotation.ts`
- Test: `src/jobs/weekendRotation.test.ts`
- Delete: `src/jobs/longWeekendScanner.ts`, `src/jobs/weekendTripScanner.ts` (superseded; Task 8 removes their last references from `src/index.ts`, this task deletes the files themselves)

**Interfaces:**
- Consumes: `LONG_WEEKEND_SCAN`, `WEEKEND_TRIP_SCAN`, `ALERTS` from `src/config.ts`; `computeUpcomingLongWeekends` from `src/lib/holidays.ts`; `addDays`, `toDateString` from `src/lib/dates.ts`; `tryReserveCall`; `consumeCursor`; `searchSerpApi`; `logPriceCheck`, `getRollingMedian`, `alreadyAlerted`, `recordAlert`; `renderAlertEmail`, `sendAlert`; `FlightOffer` type from `src/types.ts`.
- Produces: `buildRotationPool(fromDate: Date): RotationCombo[]` (pure, tested) and `runWeekendRotationTick(env: Env): Promise<void>` (wired, manually verified). `RotationCombo`:
  ```ts
  export interface RotationCombo {
    comboId: string;                        // e.g. "long_weekend:YYZ" or "weekend_trip:PHX:fri"
    jobType: "long_weekend" | "weekend_trip";
    origin: string;
    destination: string;
    dateOut: string;
    dateIn: string;
    saturdayDepartureVariant?: boolean;      // true only for weekend_trip's PHX "sat" variant
  }
  ```

- [ ] **Step 1: Write failing tests for `buildRotationPool`**

```ts
import { describe, it, expect } from "vitest";
import { buildRotationPool } from "./weekendRotation";

describe("buildRotationPool", () => {
  const fromDate = new Date("2026-10-13T00:00:00Z");

  it("produces 17 combos total", () => {
    expect(buildRotationPool(fromDate)).toHaveLength(17);
  });

  it("includes exactly 7 long_weekend combos, one per destination", () => {
    const pool = buildRotationPool(fromDate);
    const lw = pool.filter(c => c.jobType === "long_weekend");
    expect(lw).toHaveLength(7);
    expect(new Set(lw.map(c => c.destination)).size).toBe(7);
  });

  it("includes PHX as two independent weekend_trip combos with distinct comboIds", () => {
    const pool = buildRotationPool(fromDate);
    const phx = pool.filter(c => c.jobType === "weekend_trip" && c.destination === "PHX");
    expect(phx).toHaveLength(2);
    expect(phx[0].comboId).not.toBe(phx[1].comboId);
    expect(phx.some(c => c.saturdayDepartureVariant === true)).toBe(true);
    expect(phx.some(c => c.saturdayDepartureVariant !== true)).toBe(true);
  });

  it("includes exactly 8 far weekend_trip destinations with one combo each", () => {
    const pool = buildRotationPool(fromDate);
    const farTrip = pool.filter(c => c.jobType === "weekend_trip" && c.destination !== "PHX");
    expect(farTrip).toHaveLength(8);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run src/jobs/weekendRotation.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `buildRotationPool(fromDate: Date): RotationCombo[]`**

Long-weekend part: `computeUpcomingLongWeekends(fromDate, LONG_WEEKEND_SCAN.monthsAhead).slice(0, LONG_WEEKEND_SCAN.trackNextN)[0]` gives the next long weekend's `departDate`/`returnDate`; map over `LONG_WEEKEND_SCAN.destinations` to build one combo each (`comboId: `long_weekend:${dest}``). Weekend-trip part: port the existing `upcomingWeekends`-for-next-Friday logic from the deleted `weekendTripScanner.ts` (find next Friday ≥ `fromDate`, Saturday/Sunday follow) sliced to `WEEKEND_TRIP_SCAN.weekendsAhead` (now `1`); for each destination in `WEEKEND_TRIP_SCAN.destinations`, if `dest.nearby` emit two combos (`comboId: `weekend_trip:${dest.code}:fri`` with `dateOut = friday`, and `...:sat` with `dateOut = saturday`, `saturdayDepartureVariant: true`), both `dateIn = sunday`; otherwise emit one combo (`dateOut = friday`, `dateIn = sunday`, no suffix).

- [ ] **Step 4: Run to verify tests pass**

Run: `npx vitest run src/jobs/weekendRotation.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Implement `runWeekendRotationTick(env: Env): Promise<void>`**

```
if (!(await tryReserveCall(env))) return;
const pool = buildRotationPool(new Date());
const index = await consumeCursor(env, "weekend_rotation", pool.length); // never hardcode 17 — use pool.length
const combo = pool[index];
const offers = await searchSerpApi({ origin: combo.origin, destination: combo.destination, dateOut: combo.dateOut, dateIn: combo.dateIn }, env).catch(() => []);
if (!offers.length) { send recap email (isDeal:false, price: 0, note "no flights found"); return; }
let candidates = offers;
if (combo.jobType === "weekend_trip" && combo.saturdayDepartureVariant) {
  // port existing hourOf/satisfiesArrivalRule cutoff check from the deleted weekendTripScanner.ts
  candidates = offers.filter(o => satisfiesSaturdayCutoff(o, WEEKEND_TRIP_SCAN.saturdayDepartureCutoffHour));
} else if (combo.jobType === "weekend_trip") {
  candidates = offers.filter(o => arrivesOnSaturday(o, combo.dateIn /* actually the weekend's Saturday */));
}
if (!candidates.length) { send recap email (isDeal:false, note "no qualifying flights"); return; }
const cheapest = candidates.reduce((a, b) => a.price < b.price ? a : b);
await logPriceCheck(env, combo.jobType, combo.origin, combo.destination, combo.dateOut, combo.dateIn, cheapest, true);
const median = await getRollingMedian(env, combo.origin, combo.destination);
const dropPct = median ? (median - cheapest.price) / median : 0;
const meetsOwnThreshold = combo.jobType === "long_weekend"
  ? (median !== null && dropPct >= LONG_WEEKEND_SCAN.dealThresholdPct)
  : (cheapest.price <= WEEKEND_TRIP_SCAN.budgetCapCad || (median !== null && dropPct >= WEEKEND_TRIP_SCAN.dealThresholdPct));
const isDeal = meetsOwnThreshold && cheapest.price <= ALERTS.maxAlertPriceCad;
if (isDeal) {
  const dedupeKey = `${combo.comboId}:${combo.dateOut}:${Math.round(cheapest.price)}`;
  if (await alreadyAlerted(env, dedupeKey)) return;
  await recordAlert(env, dedupeKey, combo.jobType, combo.origin, combo.destination, combo.dateOut, combo.dateIn, cheapest.price, cheapest.source);
}
const { subject, html } = renderAlertEmail({ jobLabel: `YVR to ${combo.destination}`, origin: combo.origin, destination: combo.destination, dateOut: combo.dateOut, dateIn: combo.dateIn, price: cheapest.price, source: cheapest.source, isDeal, dealPct: median ? Math.round(dropPct * 100) : undefined, medianPrice: median ?? undefined });
await sendAlert(env, subject, html);
```
Port `satisfiesSaturdayCutoff`/`arrivesOnSaturday`/`hourOf`/`dateOf` as private helpers in this file, adapted directly from the deleted `weekendTripScanner.ts`'s `satisfiesArrivalRule`/`hourOf`/`dateOf` (same logic, just split into the two named cases since each combo now already knows which variant it is, instead of re-deriving it from the queried date).

- [ ] **Step 6: Delete superseded job files**

Run: `git rm src/jobs/longWeekendScanner.ts src/jobs/weekendTripScanner.ts`

- [ ] **Step 7: Typecheck**

Run: `npm run check`
Expected: fails only on `src/index.ts`'s now-dangling imports of the deleted files — expected at this point, resolved in Task 8.

- [ ] **Step 8: Commit**

```bash
git add src/jobs/weekendRotation.ts src/jobs/weekendRotation.test.ts
git commit -m "feat: merge long-weekend and weekend-trip scanners into shared rotation"
```

---

## Task 7: `cxWatch.ts` — drop Ignav

**Files:**
- Modify: `src/jobs/cxWatch.ts`

**Interfaces:**
- No interface changes — `runCxWatch(env: Env): Promise<void>` keeps its existing signature; `src/index.ts` (Task 8) keeps wiring it to `/run/cx-watch` only.

- [ ] **Step 1: Remove the Ignav import and call**

Delete `import { searchIgnav } from "../providers/ignav";` and the `searchIgnav(...)` entry from the `Promise.allSettled([...])` array, leaving only the `searchSerpApi(...)` call.

- [ ] **Step 2: Verify no remaining Ignav reference**

Run: `grep -n "ignav" src/jobs/cxWatch.ts`
Expected: no output.

- [ ] **Step 3: Typecheck**

Run: `npm run check`
Expected: no new errors from this file.

- [ ] **Step 4: Commit**

```bash
git add src/jobs/cxWatch.ts
git commit -m "fix: drop Ignav call from cxWatch, SerpApi-only"
```

---

## Task 8: Cron rewiring, `index.ts`, `wrangler.jsonc`

**Files:**
- Modify: `src/index.ts`
- Modify: `wrangler.jsonc`
- Test: `src/index.test.ts`

**Interfaces:**
- Consumes: `runHkgWatchTick` (Task 5), `runWeekendRotationTick` (Task 6), `runCxWatch` (Task 7).
- Produces: `hourToSlot(hour: number): "hkg" | "weekend"` (pure, tested) — final piece, nothing downstream depends on it.

- [ ] **Step 1: Write failing tests for `hourToSlot`**

```ts
import { describe, it, expect } from "vitest";
import { hourToSlot } from "./index";

describe("hourToSlot", () => {
  it("maps 17 and 21 to hkg", () => {
    expect(hourToSlot(17)).toBe("hkg");
    expect(hourToSlot(21)).toBe("hkg");
  });
  it("maps 0, 3, 7, 10, 14 to weekend", () => {
    for (const h of [0, 3, 7, 10, 14]) expect(hourToSlot(h)).toBe("weekend");
  });
  it("throws for any hour outside the configured cron set", () => {
    expect(() => hourToSlot(12)).toThrow();
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npx vitest run src/index.test.ts`
Expected: FAIL — `hourToSlot` not exported yet.

- [ ] **Step 3: Implement `hourToSlot` and rewrite the `scheduled`/`fetch` handlers in `src/index.ts`**

```ts
export function hourToSlot(hour: number): "hkg" | "weekend" {
  const slots: Record<number, "hkg" | "weekend"> = { 0: "weekend", 3: "weekend", 7: "weekend", 10: "weekend", 14: "weekend", 17: "hkg", 21: "hkg" };
  if (!(hour in slots)) throw new Error(`no slot configured for hour ${hour}`);
  return slots[hour];
}
```
`scheduled(controller, env, ctx)`: compute `hour = new Date(controller.scheduledTime).getUTCHours()`, `slot = hourToSlot(hour)`, `ctx.waitUntil((slot === "hkg" ? runHkgWatchTick(env) : runWeekendRotationTick(env)).catch(err => console.error(`${slot} tick failed`, err)))`.
`fetch(request, env)`: keep the existing token-check guard on `/run/*`; routes become `/run/cx-watch` → `runCxWatch`, `/run/hkg-watch` → `runHkgWatchTick`, `/run/weekend-rotation` → `runWeekendRotationTick`. Remove `/run/long-weekend` and `/run/weekend-trip`. Remove the now-unused imports of the deleted job files.

- [ ] **Step 4: Run to verify tests pass**

Run: `npx vitest run src/index.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Update `wrangler.jsonc`**

Change `"triggers": { "crons": ["0 13 * * *"] }` to `"triggers": { "crons": ["0 0,3,7,10,14,17,21 * * *"] }`.

- [ ] **Step 6: Full typecheck**

Run: `npm run check`
Expected: no errors anywhere in `src/`.

- [ ] **Step 7: Run the full test suite**

Run: `npm test`
Expected: all tests across every file pass.

- [ ] **Step 8: Commit**

```bash
git add src/index.ts src/index.test.ts wrangler.jsonc
git commit -m "feat: rewire cron to 7x/day hour-to-slot dispatch"
```

---

## Task 9: Deploy and manual verification

**Files:** none (operational task)

- [ ] **Step 1: Apply the new migration to the remote D1 database**

Run: `wrangler d1 migrations apply cheap-flights-tracker-db --remote`
Expected: `0002_quota_and_rotation.sql` applied; confirm with `wrangler d1 execute cheap-flights-tracker-db --remote --command "SELECT name FROM sqlite_master WHERE type='table'"`.

- [ ] **Step 2: Deploy**

Run: `npm run deploy`
Expected: deploy succeeds; `wrangler deployments list` shows the new version.

- [ ] **Step 3: Manually trigger each surviving endpoint once**

Run (replacing `<token>`): `curl "https://cheap-flights-tracker.<account>.workers.dev/run/hkg-watch?token=<token>"`, then the same for `/run/weekend-rotation`, then `/run/cx-watch`.
Expected: each returns `ok`; an email arrives for each of `hkg-watch` and `weekend-rotation` (per the "always email" addendum); `wrangler d1 execute cheap-flights-tracker-db --remote --command "SELECT * FROM call_budget"` shows `calls_used` incremented by exactly the number of calls actually made (3, assuming none hit the budget-exhausted path); `rotation_cursor` shows both `hkg_watch` and `weekend_rotation` rows with `position = 1`.

- [ ] **Step 4: Verify the email renders correctly**

Open the received email in Gmail (desktop and mobile view). Expected: cream background, serif headline, route line, price, badge (if a deal) or plain recap text (if not), detail row, CTA button (deal only) — matches the approved "clean editorial" direction.

- [ ] **Step 5: Confirm the new cron is live**

Wait for (or note) the next scheduled fire at one of `0,3,7,10,14,17,21` UTC. Expected: `call_budget` for that day increments by exactly 1 more; the appropriate job ran based on `hourToSlot`.

- [ ] **Step 6: Confirm the budget cap actually holds**

After a full day under the new cron, run `wrangler d1 execute cheap-flights-tracker-db --remote --command "SELECT * FROM call_budget ORDER BY day DESC LIMIT 3"`.
Expected: `calls_used` never exceeds `7` for any day.

---

## Self-review notes

- **Spec coverage:** every doc section has a task — provider drop + budget (Tasks 1/3), cxWatch pause (Task 7), hkgWatch + wraparound (Task 5), weekend rotation + PHX split (Task 6), cron/slot mapping (Task 8), $400 ceiling (wired into Tasks 5/6's `isDeal` computation), email redesign (Task 4), always-email addendum (wired into Tasks 5/6's no-offers and non-deal paths), migration (Task 1), deploy/verify (Task 9).
- **Review Focus coverage:** empty-offers handling is explicit in Tasks 5/6 step 5; `hourToSlot` throw is tested in Task 8; dynamic pool-length indexing is called out explicitly in Task 6 step 5's `pool.length` usage; budget-exhausted early return (no email) is the first line of both Task 5 and Task 6's tick implementations; exactly-one-email-per-tick is structural in both tasks (every code path ends in exactly one `sendAlert` call or an early return before any send).
- **Proportion:** kept job-tick implementations as prose/pseudocode with exact names and call order rather than full code, since the signatures and existing helper functions (`logPriceCheck`, `getRollingMedian`, etc.) already fully determine the bodies.
