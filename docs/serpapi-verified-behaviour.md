# SerpApi google_flights — verified behaviour

Facts established by making real calls, not by reading the docs. Each cost
quota. Add to this file rather than re-spending calls to re-learn something.

## `arrival_id` is REQUIRED, despite the docs

SerpApi's parameter table at https://serpapi.com/google-flights-api marks
both `departure_id` and `arrival_id` as **"No"** under Required. For
`arrival_id` that is wrong. Verified 2026-12-06:

    GET /search.json?engine=google_flights&departure_id=YVR
        &outbound_date=2027-01-16&return_date=2027-01-18&type=1
    -> HTTP 400  {"error": "Missing `arrival_id` parameter."}

**Consequence:** there is no "YVR to anywhere" search on this provider. A
destination-discovery feature has to enumerate candidate airports and search
each one. Google Flights Explore and Kiwi's `/anywhere/<date>/<date>` do
support open-destination search, but neither is this API.

## `layovers` is ABSENT on nonstop itineraries, not an empty array

Verified 2026-12-06 against YVR->YYZ, 17 groups. Captured and trimmed into
`test/fixtures/serpapi-google-flights.json`.

    stops === (flights.length - 1) === layovers.length   // every group
    'layovers' in group === false                        // every nonstop

Reading `group.layovers.length` directly throws on every nonstop, which would
take down a whole sweep. Always `group.layovers ?? []`.

Each entry is `{ duration (MINUTES), name (full airport name), id (IATA) }`.

## `total_duration` is always present, in minutes

All 17/17 groups carried it. It matters because stop COUNT alone is not
enough: that one capture held a 4h35 nonstop and a 12h30 one-stop on the same
route and date. We cannot compute elapsed time ourselves -- leg times are
local clock times and `airportData.ts` has no timezone column.

Segment objects also carry `overnight` (bool), `airline`, `airplane`,
`duration`, `legroom`, `travel_class`.

## Round trips: the first call returns the OUTBOUND leg only

The `departure_token` follow-up returns the RETURN leg's segments, not the
whole itinerary. Confirmed from a delivered production alert whose return
column read `YYZ 8:20 PM -> YVR 11:22 PM`. So `flights.length - 1` is the
stop count for *that leg*, and per-leg stop counts need both calls.

## `google_flights_calendar` returns prices only

No itinerary, no `price_insights` -- so no stops, no layovers, no times. A
calendar-screened hit still needs a stage-two `google_flights` call for
anything itinerary-shaped. See `src/providers/serpapiCalendar.ts`.
