-- Clients, and short public references for clients and searches.
--
-- Email is demoted from identity to attribute. It is mutable (people change
-- address), it is a channel rather than a person (two people share an inbox,
-- one person has three addresses), and it needs canonicalising before it can
-- be compared at all (case, dots, plus-addressing). A surrogate key has none
-- of those problems.
--
-- id is INTEGER PRIMARY KEY on purpose: in SQLite that IS the rowid, so a
-- lookup is one B-tree descent rather than the two a TEXT key costs. It is
-- also NOT what anyone sees -- public_ref is the human-facing handle, four
-- hex characters, short enough to read aloud or paste into a support reply.
-- public_ref is never used for lookup or authorisation, so a collision would
-- be cosmetic; the unique index exists to keep it that way.
CREATE TABLE IF NOT EXISTS clients (
  id               INTEGER PRIMARY KEY,
  public_ref       TEXT NOT NULL UNIQUE,
  email            TEXT,
  -- '(owner)' for watches that mail Ryan himself, so the owner is one client
  -- rather than one per NULL -- SQLite allows many NULLs in a UNIQUE column.
  email_normalised TEXT NOT NULL UNIQUE,
  created_at       TEXT NOT NULL
);

ALTER TABLE watches ADD COLUMN client_id INTEGER;
ALTER TABLE watches ADD COLUMN public_ref TEXT;

-- One client per distinct normalised address already in the table.
INSERT INTO clients (public_ref, email, email_normalised, created_at)
SELECT
  upper(substr(hex(randomblob(8)), 1, 4)),
  MIN(recipient_email),
  COALESCE(NULLIF(lower(trim(recipient_email)), ''), '(owner)'),
  datetime('now')
FROM watches
GROUP BY COALESCE(NULLIF(lower(trim(recipient_email)), ''), '(owner)');

UPDATE watches
SET client_id = (
  SELECT c.id FROM clients c
  WHERE c.email_normalised = COALESCE(NULLIF(lower(trim(watches.recipient_email)), ''), '(owner)')
);

UPDATE watches
SET public_ref = upper(substr(hex(randomblob(8)), 1, 4))
WHERE public_ref IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_watches_public_ref ON watches (public_ref);
CREATE INDEX IF NOT EXISTS idx_watches_client_id ON watches (client_id);
