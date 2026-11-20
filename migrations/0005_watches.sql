CREATE TABLE IF NOT EXISTS watches (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  origin TEXT NOT NULL,
  destination_type TEXT NOT NULL,
  destinations TEXT NOT NULL,
  depart_start TEXT NOT NULL,
  depart_end TEXT NOT NULL,
  return_start TEXT NOT NULL,
  return_end TEXT NOT NULL,
  max_price_cad REAL NOT NULL,
  recipient_email TEXT,
  bcc_email TEXT,
  priority_weight INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 0,
  require_saturday_arrival INTEGER NOT NULL DEFAULT 0,
  median_threshold_pct REAL,
  pool_type TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS watch_priority_progress (
  day TEXT NOT NULL,
  watch_id TEXT NOT NULL,
  checked_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, watch_id)
);
