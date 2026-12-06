# Design: a "fly for the sake of flying" watch

Date: 2026-12-06. Status: proposed, not built.

## Intent

Ryan wants to fly on weekends because he enjoys flying, not to reach a
destination. Out Saturday, back at YVR by Sunday afternoon, happy to stay
airside, no need to leave the airport. The trip IS the product.

This inverts two assumptions baked into every existing watch:

- **More segments is a feature, not a cost.** A normal watch wants the
  cheapest way to arrive. This one wants the most flying per dollar.
- **A long layover may be a feature, not a warning.** Six hours in Saskatoon
  is a bad connection for a traveller and an afternoon out for a hobbyist.

## What the research changed

Two findings from 2026-12-06 reshaped this before any code was written. Both
are recorded because they will otherwise be rediscovered the expensive way.

**1. There is no "YVR to anywhere" on our provider.** SerpApi documents
`arrival_id` as optional; it is not. Verified: `HTTP 400 Missing arrival_id
parameter`. See `docs/serpapi-verified-behaviour.md`. Consequence: the watch
cannot discover destinations. It must be handed a list and search each one.

**2. "More stops is cheaper" does not hold for these trips.** The mechanism
is real on long, contested origin-and-destination markets, where a carrier
with no nonstop discounts to compensate for the detour (MIT ICAT 2019:
passengers pay more for nonstop; connecting routings generally cost the
airline MORE, so the discount comes out of markup). It inverts on short
hops: a second takeoff/landing cycle and second set of airport charges on a
small fare base leave no room to undercut. Worse for YVR specifically, the
cheapest domestic fares come from Flair, a point-to-point carrier that sells
only nonstops and therefore sets the floor on every route it flies.

So the feature should **not** try to force multi-stop routings. It should
find cheap weekend round trips and *report* how much flying each one buys,
letting the cheapest-per-segment itineraries surface on their own.

## Goals

- Watch a fixed list of 15-25 destinations for cheap Sat-out / Sun-back pairs.
- Alert on a low absolute price cap, not on a percentage below median — there
  is no "usual price" for a trip taken at random.
- Surface segments and layover duration as *positive* signal.
- Reuse the existing weekend-pool and calendar-screening machinery.

## Non-goals

- Destination discovery ("anywhere"). Not possible on this provider.
- Hidden-city / throwaway ticketing. Air Canada Tariff Rule 25(E) prohibits
  it and 25(F)(2) lets AC cancel the remaining itinerary, refuse boarding and
  bill the difference; the Canadian Transportation Agency upheld exactly that
  in Decision 110-C-A-2017. The watch must never suggest an itinerary the
  user is not expected to fly in full.
- Self-transfer / separate-ticket itineraries. Kiwi's own help page concedes
  carriers "are not obligated to provide replacement flights". Out of scope.

## Anti-goals

- Anything that quietly spends more SerpApi quota than the existing watches
  can spare. See the budget section — this is the real constraint.
- Framing long layovers as warnings in this watch's emails, which would fight
  the entire point.

## The candidate list

Computed from OurAirports (great-circle from YVR, large airports with
scheduled service in CA/US/MX), then filtered by weekend feasibility. Flying
home westbound gains hours, so an eastern destination can still be back on a
Sunday afternoon.

Tier 1 — short hops, no border friction, viable as same-day turns:

    YYJ Victoria     63 km      YLW Kelowna     287 km
    SEA Seattle     204 km      PDX Portland    403 km
    YYC Calgary     687 km      YEG Edmonton    809 km

Tier 2 — the core weekend set:

    YXE Saskatoon  1204 km      SLC Salt Lake  1281 km
    SFO S Francisco 1288 km     LAS Las Vegas  1596 km
    LAX Los Angeles 1740 km     DEN Denver     1789 km
    YWG Winnipeg   1863 km      SAN San Diego  1896 km
    PHX Phoenix    1980 km      ANC Anchorage  2135 km

Tier 3 — a stretch, but the westbound return buys the time back:

    MSP Minneapolis 2304 km     DFW Dallas     2819 km
    ORD Chicago    2831 km      YYZ Toronto    3345 km
    YUL Montreal   3682 km

21 total. Canadian domestic (YYJ, YLW, YYC, YEG, YXE, YWG, YYZ, YUL) is the
frictionless subset: no border control either way, and the only one where an
airside-only connection is simple.

US destinations carry preclearance: the CBP interview happens AT YVR before
departure, 04:30-midnight, which front-loads time and admissibility risk onto
the Vancouver end and caps how early or late a transborder turn can be built.
Returning, every US and international arrival must clear CBSA at YVR, so no
airside-only loop can close at Vancouver.

Scheduled YVR service is NOT verified for all 21 — the OurAirports dataset
carries no route data. The first sweep verifies it for free: a destination
with no service simply returns no flights and can be dropped.

## Budget — the hard constraint

Today: `CALLS_PER_ACCOUNT_PER_DAY = 7` x 3 accounts = **21 calls/day**,
`CALLS_PER_TICK = 3` across 7 ticks.

A full sweep of 21 destinations costs ~21 calendar calls (one per destination
per trip length, since the calendar engine returns a whole date range for
one call). That is the ENTIRE daily budget, and the existing watches need it.

The water-filling allocator in `src/lib/watchBudget.ts` will not let this
watch starve the others — it caps each watch at one full sweep per day and
redistributes — but with ~21 calls of need against a shared 21/day, a full
sweep will take roughly three days at equal weight.

Three honest options, in preference order:

1. **Start with 10-12 destinations**, sweeping every ~1.5 days. Grow once
   the real hit rate is known.
2. **Rotate**: screen a subset per sweep, cycling the list.
3. **Raise the SerpApi allowance.** This is the only option that makes the
   full 21 refresh daily.

Do not ship this without picking one explicitly.

## Design sketch

Reuse, do not duplicate:

- `pool_type = 'regular'` already builds weekend pools (Friday departures
  plus nearby-city Saturdays). A Sat-out/Sun-back variant is a small change
  to `buildWeekendPool`, not a new subsystem.
- Calendar screening already collapses a date range into one call.
- `destinations` is already a JSON array of `{code, nearby}` — the 21
  airports go straight in. No schema change needed for the list itself.

New, and small:

- A per-watch flag (working name `flying_for_fun`) that inverts presentation:
  layover duration renders in the normal colour rather than amber, and the
  email leads with segments flown rather than treating them as a caveat.
  This is the ONLY place the L2 thresholds should change meaning.
- Alert on `max_price_cad` alone; leave `median_threshold_pct` null.

## Left to the builder

- Whether a same-day turn (out and back Saturday) is a separate watch or a
  trip length of 0 on this one.
- Whether to render `total_duration` — it is parsed onto the offer today and
  unused. For this watch it is arguably the headline number, since "12h30 of
  flying for $180" is the actual product.
- Which of the three budget options to take. That is Ryan's call, not the
  builder's, because option 3 costs money.
