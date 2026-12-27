-- Daily totals for the signup page A/B test: how many new visitors were shown
-- each design, and how many accepted requests came from each. Counts only,
-- nothing about who.
CREATE TABLE IF NOT EXISTS ab_counts (
  day TEXT NOT NULL,       -- YYYY-MM-DD, UTC
  variant TEXT NOT NULL,   -- 'a' classic | 'b' boarding pass
  event TEXT NOT NULL,     -- 'view' | 'signup'
  n INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, variant, event)
);
