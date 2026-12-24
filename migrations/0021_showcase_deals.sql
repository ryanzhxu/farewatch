-- Fares found for the homepage's rolling "deals we've found" background,
-- seeded manually via /run/showcase-seed (never on cron -- see src/jobs/showcaseSeed.ts).
-- One row per route in SHOWCASE_ROUTES; popularity_rank lets a re-seed replace
-- a route's row in place rather than accumulating stale duplicates.
CREATE TABLE IF NOT EXISTS showcase_deals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  origin TEXT NOT NULL,
  destination TEXT NOT NULL,
  date_out TEXT NOT NULL,
  date_in TEXT,
  price REAL NOT NULL,
  currency TEXT NOT NULL,
  popularity_rank INTEGER NOT NULL,
  found_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_showcase_deals_rank ON showcase_deals (popularity_rank);
