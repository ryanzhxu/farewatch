CREATE TABLE IF NOT EXISTS price_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_type TEXT NOT NULL,
  origin TEXT NOT NULL,
  destination TEXT NOT NULL,
  date_out TEXT NOT NULL,
  date_in TEXT,
  source TEXT NOT NULL,
  flight_numbers TEXT,
  price REAL NOT NULL,
  currency TEXT NOT NULL,
  matched_target INTEGER NOT NULL DEFAULT 0,
  checked_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_price_checks_route_date
  ON price_checks (origin, destination, date_out, date_in);

CREATE TABLE IF NOT EXISTS alerts_sent (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dedupe_key TEXT NOT NULL UNIQUE,
  job_type TEXT NOT NULL,
  origin TEXT NOT NULL,
  destination TEXT NOT NULL,
  date_out TEXT NOT NULL,
  date_in TEXT,
  price REAL NOT NULL,
  source TEXT NOT NULL,
  sent_at TEXT NOT NULL
);
