# Signup page "Boarding pass" + A/B split

**Goal:** ship design B as variant `b` of the public signup page, with today's page kept as
variant `a` and both measured.

**Spec:** `design/redesign-2026-12.md` (untracked, in the main checkout), approved 2026-12-27:
two inputs for nights and give-or-take, one static "Recently seen" line.

**Constraints:** same field ids, API payload and behavior; CSS gradients only; honor
`prefers-reduced-motion`; existing tests keep passing; no deploy or merge without asking.

## Tasks

1. **Split and counting** (`test/designSplit.test.ts` first)
   - `src/public/designSplit.ts`: `variantFromCookie`, `chooseVariant`, `variantCookie`, `recordAb`.
   - `migrations/0022_ab_counts.sql`: `ab_counts(day, variant, event, n)`.
   - `src/index.ts`: 50/50 on `/` and `/subscribe`, cookie `fw_design` for 90 days, `no-store`.
     `?design=a|b` previews without a cookie or a count. A view is counted once per new cookie.
   - `src/public/submit.ts`: count a `signup` when an accepted request carries the cookie.
   - `src/public/privacyPage.ts`: disclose the cookie.
2. **Pages**
   - `src/public/subscribePageClassic.ts`: today's page, verbatim, as `renderClassicSubscribePage`.
   - `src/public/subscribePage.ts`: design B. Also clears the picked airport codes on
     "Request another search" (today they survive the reset).
3. **Verify:** `npm run check`, `npm test`, then `npm run dev` in a browser at desktop and
   mobile widths, including a real submit against local D1.

## Before deploying

The deploy workflow does not apply migrations. Run `npm run db:migrate -- --remote` first,
otherwise views and signups go uncounted (the pages still work).

## Reading the result

    SELECT variant, event, SUM(n) FROM ab_counts GROUP BY variant, event;

To end the test, make `/` always render the winner and delete the other page.
