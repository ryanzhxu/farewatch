-- Show the Google Flights link on this watch's emails even when the fare is
-- not a deal.
--
-- A status report says "the cheapest was $812" and otherwise gives no way to
-- go and look at it, which is the first thing anyone wants to do on reading
-- the number. Per watch rather than global: on a watch that reports every
-- sweep, a link to a fare nobody wants is noise.
ALTER TABLE watches ADD COLUMN always_link INTEGER NOT NULL DEFAULT 0;
