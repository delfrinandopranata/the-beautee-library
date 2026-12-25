-- Cash rounding, sales that end without full payment, and a second person for entries in the books.
-- Additive only: earlier code keeps working, because every new column has a neutral default.

INSERT INTO accounts VALUES
 ('5510','Pembulatan tunai','Cash rounding','expense'),
 ('5700','Piutang tak tertagih','Bad debts','expense');

-- 'amount' is what a payment settles or gives back. Cash that really moved is amount + rounding.
ALTER TABLE tenders ADD COLUMN rounding INTEGER NOT NULL DEFAULT 0 CHECK (rounding BETWEEN -4 AND 4);
ALTER TABLE refunds ADD COLUMN rounding INTEGER NOT NULL DEFAULT 0 CHECK (rounding BETWEEN -4 AND 4);
CREATE TRIGGER tender_rounding BEFORE UPDATE OF rounding ON tenders WHEN OLD.state IN ('verified','unmatched','disputed') BEGIN SELECT RAISE(ABORT,'invoice_immutable'); END;
CREATE TRIGGER refund_rounding BEFORE UPDATE OF rounding ON refunds WHEN OLD.state <> 'pending' BEGIN SELECT RAISE(ABORT,'invoice_immutable'); END;

-- A request to end a sale is either to cancel it or to give up what is still owed.
ALTER TABLE invoices ADD COLUMN close_as TEXT NOT NULL DEFAULT 'void' CHECK (close_as IN ('void','write_off'));
ALTER TABLE invoices ADD COLUMN written_off INTEGER NOT NULL DEFAULT 0 CHECK (written_off >= 0);

-- 1 when one person did both halves because nobody else could. The app checks that at the moment of writing.
ALTER TABLE invoices ADD COLUMN alone INTEGER NOT NULL DEFAULT 0 CHECK (alone IN (0,1));
ALTER TABLE refunds ADD COLUMN alone INTEGER NOT NULL DEFAULT 0 CHECK (alone IN (0,1));
ALTER TABLE drawers ADD COLUMN alone INTEGER NOT NULL DEFAULT 0 CHECK (alone IN (0,1));
ALTER TABLE expenses ADD COLUMN alone INTEGER NOT NULL DEFAULT 0 CHECK (alone IN (0,1));

-- The same rules as before, except that a partly paid sale can be cancelled once its money went back,
-- that writing off needs two people as well, and that one person may act alone when that is marked.
DROP TRIGGER invoice_step;
CREATE TRIGGER invoice_step BEFORE UPDATE OF state ON invoices WHEN NEW.state <> OLD.state BEGIN
  SELECT CASE WHEN NOT (
    (OLD.state = 'draft' AND NEW.state IN ('issued','partially_paid','settled','void'))
    OR (OLD.state = 'issued' AND NEW.state IN ('partially_paid','settled','void'))
    OR (OLD.state = 'partially_paid' AND NEW.state IN ('settled','void'))
  ) THEN RAISE(ABORT,'invalid_transition') END;
  SELECT CASE WHEN ((NEW.state = 'void' AND OLD.state <> 'draft') OR NEW.written_off > 0)
    AND (NEW.voided_by IS NULL OR NEW.void_by IS NULL OR (NEW.voided_by = NEW.void_by AND NEW.alone = 0))
  THEN RAISE(ABORT,'second_person_required') END;
END;
CREATE TRIGGER invoice_written_off BEFORE UPDATE OF written_off ON invoices
WHEN NEW.written_off <> OLD.written_off AND NOT (OLD.state IN ('issued','partially_paid') AND NEW.state = 'settled') BEGIN SELECT RAISE(ABORT,'invoice_immutable'); END;

DROP TRIGGER refund_step;
CREATE TRIGGER refund_step BEFORE UPDATE OF state ON refunds WHEN NEW.state <> OLD.state BEGIN
  SELECT CASE WHEN OLD.state <> 'pending' THEN RAISE(ABORT,'invalid_transition') END;
  SELECT CASE WHEN NEW.state = 'succeeded' AND (NEW.approved_by = '' OR (NEW.approved_by = NEW.created_by AND NEW.alone = 0)) THEN RAISE(ABORT,'second_person_required') END;
END;
DROP TRIGGER refund_approver;
CREATE TRIGGER refund_approver BEFORE UPDATE OF approved_by ON refunds WHEN NEW.approved_by = NEW.created_by AND NEW.alone = 0 BEGIN SELECT RAISE(ABORT,'second_person_required'); END;

DROP TRIGGER drawer_step;
CREATE TRIGGER drawer_step BEFORE UPDATE OF state ON drawers WHEN NEW.state <> OLD.state BEGIN
  SELECT CASE WHEN OLD.state = 'closed' THEN RAISE(ABORT,'invalid_transition') END;
  SELECT CASE WHEN NEW.state = 'closed' AND COALESCE(NEW.variance, 1) <> 0 AND (NEW.closed_by IS NULL OR (NEW.closed_by = NEW.counted_by AND NEW.alone = 0)) THEN RAISE(ABORT,'second_person_required') END;
END;

DROP TRIGGER expense_step;
CREATE TRIGGER expense_step BEFORE UPDATE OF state ON expenses WHEN NEW.state <> OLD.state BEGIN
  SELECT CASE WHEN OLD.state <> 'submitted' THEN RAISE(ABORT,'invalid_transition') END;
  SELECT CASE WHEN NEW.state = 'approved' AND (NEW.decided_by IS NULL OR (NEW.decided_by = NEW.created_by AND NEW.alone = 0)) THEN RAISE(ABORT,'second_person_required') END;
END;

-- Manual journals and changes to one's own earnings. Nothing is posted before a request is approved.
CREATE TABLE book_requests (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  kind TEXT NOT NULL CHECK (kind IN ('journal','adjustment')),
  -- The date of a journal. An adjustment counts on the day it is approved.
  date TEXT NOT NULL,
  -- Total of the debits, or the signed change of the earnings.
  amount INTEGER NOT NULL CHECK (amount <> 0),
  staff_id TEXT REFERENCES staff(id),
  note TEXT NOT NULL,
  -- [[account, debit, credit]] of a journal.
  entries TEXT NOT NULL DEFAULT '[]',
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','declined')),
  alone INTEGER NOT NULL DEFAULT 0 CHECK (alone IN (0,1)),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  decided_by TEXT,
  decided_at INTEGER,
  CHECK ((kind = 'adjustment') = (staff_id IS NOT NULL)),
  CHECK (state = 'pending' OR decided_by IS NOT NULL),
  CHECK (state <> 'approved' OR decided_by <> created_by OR alone = 1)
) STRICT;
CREATE INDEX book_request_list ON book_requests(branch_id, kind, state, created_at);
CREATE TRIGGER book_request_step BEFORE UPDATE ON book_requests WHEN OLD.state <> 'pending' BEGIN SELECT RAISE(ABORT,'invalid_transition'); END;
CREATE TRIGGER book_request_frozen BEFORE UPDATE OF branch_id, kind, date, amount, staff_id, note, entries, created_by ON book_requests BEGIN SELECT RAISE(ABORT,'invoice_immutable'); END;
