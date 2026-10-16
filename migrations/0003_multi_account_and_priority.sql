CREATE TABLE IF NOT EXISTS call_budget_accounts (
  day TEXT NOT NULL,
  account TEXT NOT NULL,
  calls_used INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, account)
);

CREATE TABLE IF NOT EXISTS priority_progress (
  day TEXT PRIMARY KEY,
  checked_count INTEGER NOT NULL DEFAULT 0
);
