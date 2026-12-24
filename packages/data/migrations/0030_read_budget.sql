-- Keep everyday screens cheap as history grows. The free plan counts every row a query looks at,
-- so each of these replaces a scan over all past work with a lookup. Additive only.

-- Units waiting to be cleaned. Read on every availability search, for every unit.
CREATE INDEX reset_unit ON resets(resource_id) WHERE state = 'open';

-- Payments by state in the order they are listed. Replaces the shorter index on the same columns.
DROP INDEX tender_state;
CREATE INDEX tender_state ON tenders(branch_id, state, verified_at);
CREATE INDEX tender_deposit ON tenders(branch_id, created_at) WHERE purpose = 'deposit';
CREATE INDEX deposit_invoice ON deposit_events(invoice_id) WHERE invoice_id IS NOT NULL;

-- Stages of one service, used by material costs.
CREATE INDEX stage_item ON visit_stages(item_id, seq);

-- Two conditions such as "this visit and this stylist" can use one index only. Between equals SQLite takes
-- the newest, which led it through everything the stylist or the service ever had. The visit is always the
-- narrow side, so its index is created last.
DROP INDEX item_visit;
CREATE INDEX item_visit ON visit_items(visit_id, seq);
-- With that, the two wider copies from 0014 are never needed, and each cost a write for every booked service.
DROP INDEX item_visit_staff;
DROP INDEX item_visit_service;

-- Handover notes for one person. Every phone asks for them once a minute.
CREATE INDEX handoff_to ON stage_handoffs(to_staff_id, at);

-- Attendance of one outlet by day.
CREATE INDEX clock_day ON clock_events(branch_id, at);

-- The same rule as before. Placing one booking used to read every past claim of its stylist and chair.
DROP TRIGGER claim_guard;
CREATE TRIGGER claim_guard BEFORE INSERT ON claims BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM visits WHERE id = NEW.visit_id AND branch_id = NEW.branch_id
    AND (state IN ('confirmed','arrived','in_service') OR (state = 'held' AND hold_expires > unixepoch()))
  ) THEN RAISE(ABORT,'inactive_visit') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM claims c JOIN visits v ON v.id = c.visit_id
    WHERE c.resource_id = NEW.resource_id
      -- The widest window that can matter, written so that the index finds it without reading past work.
      AND c.ends > NEW.starts - (SELECT travel_minutes * 60 FROM org)
      -- Travel time separates work in different outlets.
      AND c.ends > NEW.starts - CASE WHEN c.branch_id <> NEW.branch_id THEN (SELECT travel_minutes * 60 FROM org) ELSE 0 END
      AND c.starts < NEW.ends + CASE WHEN c.branch_id <> NEW.branch_id THEN (SELECT travel_minutes * 60 FROM org) ELSE 0 END
      AND (v.state IN ('confirmed','arrived','in_service') OR (v.state = 'held' AND v.hold_expires > unixepoch()))
  ) THEN RAISE(ABORT,'resource_conflict') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM blocks b WHERE b.resource_id = NEW.resource_id AND b.released_at IS NULL
    AND b.starts < NEW.ends AND NEW.starts < b.ends
  ) THEN RAISE(ABORT,'resource_blocked') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM resources r JOIN assignments a ON a.resource_id = r.id AND a.branch_id = NEW.branch_id
    WHERE r.id = NEW.resource_id AND (r.condition IN ('fault','retired') OR a.active = 0)
  ) THEN RAISE(ABORT,'resource_blocked') END;
END;

-- Whether a visit has an issued bill. The till, the overview and the list of open work all ask which
-- finished visits have none, and used to look up the invoice of every recent visit to find out.
ALTER TABLE visits ADD COLUMN billed INTEGER NOT NULL DEFAULT 0 CHECK (billed IN (0, 1));
UPDATE visits SET billed = 1 WHERE EXISTS (SELECT 1 FROM invoices i WHERE i.visit_id = visits.id AND i.state <> 'void' AND i.state <> 'draft');
CREATE INDEX visit_unbilled ON visits(branch_id, completed_at) WHERE state = 'completed' AND billed = 0;
CREATE TRIGGER invoice_bills AFTER INSERT ON invoices WHEN NEW.visit_id IS NOT NULL AND NEW.state NOT IN ('draft','void') BEGIN
  UPDATE visits SET billed = 1 WHERE id = NEW.visit_id;
END;
-- A visit has at most one bill that is not void, so the bill that changes decides.
CREATE TRIGGER invoice_rebills AFTER UPDATE OF state ON invoices WHEN NEW.visit_id IS NOT NULL AND NEW.state <> OLD.state BEGIN
  UPDATE visits SET billed = NEW.state NOT IN ('draft','void') WHERE id = NEW.visit_id AND billed <> (NEW.state NOT IN ('draft','void'));
END;
