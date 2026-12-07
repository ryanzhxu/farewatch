-- One-way watches.
--
-- 'return' | 'one_way'. Defaulted so every existing row keeps its behaviour
-- without a backfill.
--
-- Measured before building: the calendar engine DOES accept type=2 with no
-- round_trip_days, returning one priced point per departure date. So a
-- one-way is screened in a single call per 180-day chunk, where a return
-- costs one call per trip length. One-way is the CHEAPEST watch shape, not
-- the most expensive -- the opposite of what the round-trip-only code implied.
ALTER TABLE watches  ADD COLUMN trip_type TEXT NOT NULL DEFAULT 'return';
ALTER TABLE requests ADD COLUMN trip_type TEXT NOT NULL DEFAULT 'return';
