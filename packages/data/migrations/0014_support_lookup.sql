-- Find what happened in one request from the reference that people see in an error message.
CREATE INDEX audit_request ON audit(request_id);
CREATE INDEX outbox_request ON outbox(request_id);

-- The replay of a busy day (scripts/load/busy-day.mjs) showed three screens that refresh every 30 seconds and read
-- every past visit of a service or person, or every past clean-up. With these they read only the visits they show.
CREATE INDEX item_visit_staff ON visit_items(visit_id, staff_id);
CREATE INDEX item_visit_service ON visit_items(visit_id, service_id);
CREATE INDEX reset_done ON resets(branch_id, state, done_at);
