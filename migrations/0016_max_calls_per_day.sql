-- An absolute ceiling on how many SerpApi calls a day one watch may spend.
--
-- The priority slider is relative: it decides who gets squeezed when the
-- watches collectively want more than the budget. It cannot say "this one
-- gets exactly one call a day", because the allocator hands a watch whatever
-- the others cannot absorb -- with everything else capped at a single full
-- sweep, the lowest weight still collected 13.
--
-- NULL means no ceiling, which is every existing row and the default.
ALTER TABLE watches ADD COLUMN max_calls_per_day INTEGER;
