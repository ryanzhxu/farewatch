-- Stops the sweep paying for routes that never return a flight.
--
-- A zero-offer search currently records nothing at all: the runner emails (if
-- reporting is on) and returns. So a route with no service between the two
-- airports -- a typo, a cancelled route, a city pair nobody flies -- is
-- searched again every tick, forever, at one SerpApi call a time.
--
-- Keyed on the ROUTE, not the watch: two watches on YVR->XYZ share the same
-- dead route, and neither should pay to rediscover it.
--
-- consecutive_empty counts searches that returned no offers AT ALL. It resets
-- to zero the moment anything comes back, so a single sold-out date pair
-- cannot condemn a route -- only a run of empties across different dates can.
CREATE TABLE IF NOT EXISTS route_health (
  origin            TEXT NOT NULL,
  destination       TEXT NOT NULL,
  consecutive_empty INTEGER NOT NULL DEFAULT 0,
  -- When the streak last advanced. A dead route is retried after a cooling
  -- period so a seasonal route can come back on its own, rather than needing
  -- a human to notice and clear it.
  last_empty_at     TEXT,
  PRIMARY KEY (origin, destination)
);
