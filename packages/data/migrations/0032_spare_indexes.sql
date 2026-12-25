-- Three indexes that another one already covers. Each cost a write for every booked service or cleaned unit.
-- reset_done (0014) serves the finished clean-ups, and item_visit (0030) serves the services of a visit.
DROP INDEX reset_finished;
DROP INDEX item_visit_staff;
DROP INDEX item_visit_service;
