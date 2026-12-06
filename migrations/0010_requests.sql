-- Incoming requests from the public subscribe page, awaiting approval.
--
-- Deliberately NOT the watches table. A request is a stranger's ASK; a watch
-- is a commitment of SerpApi budget. Keeping them apart means an unapproved
-- request can never cost a call, and means a request can be rejected without
-- leaving a disabled watch row behind.
--
-- The public form is not live yet -- it renders only behind the admin
-- password, pending a privacy policy and a deletion path -- so this table
-- starts empty and is fed by the admin seeding or, later, that form.
CREATE TABLE IF NOT EXISTS requests (
  id              TEXT PRIMARY KEY,
  -- What the requester typed. Stored verbatim; approval is what normalises it
  -- into a watch, so the original ask survives an edit during review.
  name            TEXT NOT NULL,
  email           TEXT NOT NULL,
  origin          TEXT NOT NULL,
  destinations    TEXT NOT NULL,          -- JSON array, same shape as watches
  depart_start    TEXT NOT NULL,
  depart_end      TEXT NOT NULL,
  return_start    TEXT NOT NULL,
  return_end      TEXT NOT NULL,
  max_price_cad   INTEGER NOT NULL,
  -- 'pending' | 'approved' | 'rejected'. Approved rows keep their row and
  -- point at the watch they became, so the queue is an audit trail rather
  -- than a spool that forgets.
  status          TEXT NOT NULL DEFAULT 'pending',
  watch_id        TEXT,
  created_at      TEXT NOT NULL,
  decided_at      TEXT
);

CREATE INDEX IF NOT EXISTS idx_requests_status ON requests (status, created_at);
