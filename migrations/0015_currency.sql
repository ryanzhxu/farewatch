-- The currency a watch is quoted in.
--
-- SerpApi takes `currency` and prices in it, so nothing is converted anywhere
-- and there is no FX service behind this. The consequence lives in
-- getRollingMedian, which now filters on this column: price history is per
-- currency, because comparing 640 EUR against a median built from CAD would
-- be wrong in a way nothing would report.
--
-- Defaulting to CAD makes every existing row correct rather than merely
-- unset: everything this app has ever searched for was priced in CAD.
ALTER TABLE watches ADD COLUMN currency TEXT NOT NULL DEFAULT 'CAD';
ALTER TABLE requests ADD COLUMN currency TEXT NOT NULL DEFAULT 'CAD';
