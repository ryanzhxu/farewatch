# Learnings from leave-flight-optimizer (deleted project, 2026-11-08)

`leave-flight-optimizer` was a separate project (PTO/bridge-day/long-weekend planner) that reused this project's flight-provider code (`src/providers/serpapi.ts`, `src/providers/ignav.ts` — same corrected Ignav schema: `ignav.com/api/fares/*`, `X-Api-Key` header, `price.amount` + `outbound`/`inbound` legs). It was deleted after an MVP stage; these are the reusable ideas it produced, worth keeping here since this is the project that still owns the flight-search surface.

## Reusable ideas

1. **Two-stage search to keep ranking and pricing decoupled.** Stage 1 ranks all candidate windows/targets by a pure scheduling metric with *zero* network calls. Stage 2 only fetches live price for the top ~10 by that ranking and nudges order *within* that shortlist. A candidate outside the shortlist can never be pulled back in by a cheap price — keeps "what's worth checking" and "what's cheap" from fighting each other. Could apply here if `cheap-flights-tracker` ever ranks many route/date combinations before pricing them.

2. **Routing-template matching.** Representing a "preferred" routing (specific outbound/return flight numbers) as structured data separate from live price search, so a search result can be checked against "is this the routing I actually want" independently of "is this the cheapest." Relevant if this tracker ever needs to prefer specific carriers/routings over the absolute cheapest match.

3. **A real discrepancy worth remembering about provider data**: when cross-checking SerpApi/Ignav, treat any stated fixture/expectation as something to verify against the live computation rather than trust blindly — a date-math assumption that looked obviously right turned out to be off by one day once a secondary holiday rule was applied correctly.

## Where to look if reviving the bigger planner idea
The original project also built a from-scratch BC statutory holiday calendar and a generic anchor-date trip planner (bridge-window clustering, days-off-per-PTO-day ranking) that had nothing to do with flight data specifically — those pieces live in `/Users/ryan.xu/Developer/_project-learnings/leave-flight-optimizer.md` if the PTO-planning side of that project is ever picked back up, separate from this tracker.
