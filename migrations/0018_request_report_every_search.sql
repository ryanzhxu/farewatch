-- Lets a public requester ask, at submission time, for a report on every
-- search this watch runs -- not only the ones that find a deal.
--
-- Watches already have this flag (migration 0006); requests did not, so an
-- approved request always inherited the false default and the requester had
-- no way to ask otherwise. approveRequest carries this straight onto the
-- watch it creates.
ALTER TABLE requests ADD COLUMN report_every_search INTEGER NOT NULL DEFAULT 0;
