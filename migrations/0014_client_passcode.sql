-- The secret printed in every email beside the Edit link.
--
-- Fixed per subscriber rather than rotated per email: people act on mail that
-- is days old, and a rotating code would make the oldest message in an inbox
-- -- often the one they dig up -- the one guaranteed to fail.
--
-- Nullable because it is minted at approval. Clients created before this
-- migration get one the first time they are looked up.
ALTER TABLE clients ADD COLUMN passcode TEXT;
