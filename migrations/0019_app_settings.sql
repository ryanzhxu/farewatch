-- A single global override, owned by the admin dashboard: "email me after
-- every search, for every watch, regardless of that watch's own report-every-
-- search setting." One row by design -- this is the owner's own inbox
-- preference, not a per-watch one, so there is nothing to key it by.
CREATE TABLE IF NOT EXISTS app_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  watch_all_flights INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO app_settings (id, watch_all_flights) VALUES (1, 0);
