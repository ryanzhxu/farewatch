-- Failed-login throttling for the admin surface.
--
-- Until now the admin password had unlimited guess attempts, and the only
-- thing making that acceptable was that nobody knew the endpoint existed.
-- That stops being part of the defence the moment this repository is public,
-- so the limit has to be real rather than circumstantial.
--
-- Keyed on the client IP as Cloudflare reports it (CF-Connecting-IP), which
-- the edge sets and a caller cannot forge. A shared IP means colleagues
-- behind one NAT share a budget -- acceptable for a single-operator admin
-- page, and the window is short.
CREATE TABLE IF NOT EXISTS auth_attempts (
  ip               TEXT PRIMARY KEY,
  failures         INTEGER NOT NULL DEFAULT 0,
  -- Start of the current window. Failures older than the window are forgotten
  -- rather than accumulating forever, so an honest typo months ago cannot
  -- combine with one today to lock the owner out.
  first_failure_at TEXT NOT NULL,
  last_failure_at  TEXT NOT NULL
);
