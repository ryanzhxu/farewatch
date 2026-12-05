-- Per-watch unsubscribe token.
--
-- A random 128-bit token stored alongside the watch, rather than an HMAC of
-- the watch id. An HMAC would need a new signing secret set via
-- `wrangler secret put`, which blocks the feature on a manual step and gives
-- nothing extra: a stored random token is just as unguessable and can be
-- rotated per watch by writing a new value.
--
-- Existing rows are backfilled with SQLite's own randomblob so every watch
-- already in production gets a working link on the next alert.
ALTER TABLE watches ADD COLUMN unsubscribe_token TEXT;

UPDATE watches
SET unsubscribe_token = lower(hex(randomblob(16)))
WHERE unsubscribe_token IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_watches_unsubscribe_token
  ON watches (unsubscribe_token);
