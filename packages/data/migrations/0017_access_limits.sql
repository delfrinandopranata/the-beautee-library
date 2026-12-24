-- Limits on who may do what for a client, additive only.

-- A client that an outlet knows although they never visited it. The desk found them by their full phone
-- number, and this row says who did and when. Visits and waiting list entries speak for themselves.
CREATE TABLE client_outlets (
  client_id TEXT NOT NULL REFERENCES clients(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  how TEXT NOT NULL CHECK (how IN ('phone')),
  actor TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (client_id, branch_id)
) STRICT;

-- A late cancellation recorded as the salon's own decision, so that no fee is due. It waits here until someone
-- who may waive a fee agrees. The visit itself is cancelled at once. Deposit and package visits wait with it.
CREATE TABLE fee_waivers (
  visit_id TEXT PRIMARY KEY NOT NULL REFERENCES visits(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  fee INTEGER NOT NULL CHECK (fee > 0),
  state TEXT NOT NULL CHECK (state IN ('pending','approved','refused')),
  requested_by TEXT NOT NULL,
  requested_at INTEGER NOT NULL DEFAULT (unixepoch()),
  decided_by TEXT,
  decided_at INTEGER,
  CHECK ((state = 'pending') = (decided_by IS NULL))
) STRICT;
CREATE INDEX waiver_open ON fee_waivers(branch_id, requested_at) WHERE state = 'pending';
CREATE TRIGGER waiver_once BEFORE UPDATE ON fee_waivers WHEN OLD.state <> 'pending' BEGIN
  SELECT RAISE(ABORT,'invalid_transition');
END;

-- Erasing a client takes typed words out of three records that never change otherwise. Every other column
-- stays frozen, and the words can only be removed, never replaced by others.
DROP TRIGGER override_frozen;
CREATE TRIGGER override_frozen BEFORE UPDATE ON start_overrides
WHEN NOT (NEW.reason = '(dihapus / deleted)' AND NEW.id = OLD.id AND NEW.visit_id = OLD.visit_id AND NEW.branch_id = OLD.branch_id
  AND NEW.covers = OLD.covers AND NEW.actor = OLD.actor AND NEW.at = OLD.at)
BEGIN SELECT RAISE(ABORT,'version_immutable'); END;
DROP TRIGGER move_frozen;
CREATE TRIGGER move_frozen BEFORE UPDATE ON stock_moves
WHEN NOT (NEW.reason = '' AND NEW.id = OLD.id AND NEW.branch_id = OLD.branch_id AND NEW.product_id = OLD.product_id AND NEW.lot_id = OLD.lot_id
  AND NEW.qty = OLD.qty AND NEW.kind = OLD.kind AND NEW.source = OLD.source AND NEW.cost IS OLD.cost AND NEW.actor = OLD.actor AND NEW.at = OLD.at
  AND NEW.origin IS OLD.origin AND NEW.on_date IS OLD.on_date)
BEGIN SELECT RAISE(ABORT,'move_immutable'); END;
DROP TRIGGER journal_post;
CREATE TRIGGER journal_post BEFORE UPDATE ON journals BEGIN
  SELECT CASE WHEN OLD.posted = 1 AND NOT (NEW.memo = '(dihapus / deleted)' AND NEW.id = OLD.id AND NEW.branch_id = OLD.branch_id AND NEW.date = OLD.date
    AND NEW.source_type = OLD.source_type AND NEW.source_id = OLD.source_id AND NEW.posted = OLD.posted AND NEW.reverses IS OLD.reverses
    AND NEW.created_by = OLD.created_by AND NEW.created_at = OLD.created_at)
  THEN RAISE(ABORT,'journal_immutable') END;
  SELECT CASE WHEN OLD.posted = 0 AND NEW.posted = 1 AND (
    (SELECT COUNT(*) FROM entries WHERE journal_id = NEW.id) < 2 OR
    (SELECT SUM(debit) - SUM(credit) FROM entries WHERE journal_id = NEW.id) <> 0
  ) THEN RAISE(ABORT,'journal_unbalanced') END;
END;
