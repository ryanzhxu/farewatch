-- Trip length as a first-class constraint.
--
-- A watch has only a depart window and a return window, so "about a week in
-- May" has to be expressed as two overlapping ranges -- and every trip length
-- inside that box then gets searched. Measured: "Toronto in May, about a
-- week" costs 39 calendar calls, nearly twice the whole daily budget, because
-- the box admits lengths from 1 to 39 days. With the constraint stated
-- directly the same request costs about 5.
--
-- NULL means "any length that fits the windows", which is exactly today's
-- behaviour -- so every existing watch is unaffected until someone sets them.
ALTER TABLE watches ADD COLUMN trip_length_min INTEGER;
ALTER TABLE watches ADD COLUMN trip_length_max INTEGER;

-- Requests carry it too, so the cost quoted in the queue is the cost the
-- approved watch will actually have.
ALTER TABLE requests ADD COLUMN trip_length_min INTEGER;
ALTER TABLE requests ADD COLUMN trip_length_max INTEGER;
