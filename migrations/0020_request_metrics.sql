-- An anonymous record of every ask made through the public subscribe form,
-- accepted or refused -- not who asked, just the shape of the ask: how many
-- destinations, how wide a trip-length range, what it would have cost. No
-- email, no name, no exact dates: this exists to tell us whether a limit
-- (like MAX_GIVE_OR_TAKE or MAX_PUBLIC_DESTINATIONS) is biting real visitors
-- or sitting unused, which the `requests`/`watches` tables alone cannot --
-- they only remember what was accepted, not what was turned away or why.
CREATE TABLE IF NOT EXISTS request_metrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  outcome TEXT NOT NULL,              -- 'accepted' | 'rejected'
  reject_reason TEXT,                 -- null when accepted
  origin TEXT,
  destination_count INTEGER,
  trip_type TEXT,
  window_days INTEGER,
  trip_length_min INTEGER,
  trip_length_max INTEGER,
  calls_per_sweep INTEGER,
  max_price_cad REAL,
  currency TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_request_metrics_created_at ON request_metrics (created_at);
