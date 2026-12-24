-- Checkout and finance. Additive only: earlier code keeps working with these columns and tables.

-- What reception needs at the till. Tax rates stay on the outlet itself.
CREATE TABLE finance_settings (
  branch_id TEXT PRIMARY KEY NOT NULL REFERENCES branches(id),
  service_bps INTEGER NOT NULL DEFAULT 0 CHECK (service_bps BETWEEN 0 AND 3000),
  -- Text of the salon's own static merchant QR. It is only displayed. The app never contacts a provider.
  qris_payload TEXT NOT NULL DEFAULT '',
  qris_name TEXT NOT NULL DEFAULT '',
  bank_details TEXT NOT NULL DEFAULT '',
  updated_by TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
) STRICT;

INSERT INTO accounts VALUES
 ('1300','Piutang klien','Client receivables','asset'),
 ('4010','Pendapatan biaya layanan','Service charge revenue','revenue');

-- A service charge is part of the total but not of net sales. 'prepaid' is value paid for earlier with a package.
ALTER TABLE invoices ADD COLUMN service_charge INTEGER NOT NULL DEFAULT 0;
ALTER TABLE invoices ADD COLUMN service_bps INTEGER NOT NULL DEFAULT 0;
ALTER TABLE invoices ADD COLUMN prepaid INTEGER NOT NULL DEFAULT 0;
-- The open cart of a draft, with requested and approved discounts. Cleared when the invoice is issued.
ALTER TABLE invoices ADD COLUMN cart TEXT;
ALTER TABLE invoices ADD COLUMN void_reason TEXT;
ALTER TABLE invoices ADD COLUMN void_by TEXT;
ALTER TABLE invoices ADD COLUMN voided_by TEXT;
CREATE INDEX invoice_open ON invoices(branch_id, state) WHERE state IN ('draft','issued','partially_paid');
ALTER TABLE invoice_lines ADD COLUMN service_charge INTEGER NOT NULL DEFAULT 0;

CREATE TRIGGER invoice_frozen_more BEFORE UPDATE OF service_charge, service_bps, prepaid, branch_id, visit_id, business_date ON invoices
WHEN OLD.state <> 'draft' BEGIN SELECT RAISE(ABORT,'invoice_immutable'); END;
CREATE TRIGGER invoice_keep BEFORE DELETE ON invoices WHEN OLD.number IS NOT NULL BEGIN SELECT RAISE(ABORT,'invoice_immutable'); END;
CREATE TRIGGER invoice_step BEFORE UPDATE OF state ON invoices WHEN NEW.state <> OLD.state BEGIN
  SELECT CASE WHEN NOT (
    (OLD.state = 'draft' AND NEW.state IN ('issued','partially_paid','settled','void'))
    OR (OLD.state = 'issued' AND NEW.state IN ('partially_paid','settled','void'))
    OR (OLD.state = 'partially_paid' AND NEW.state = 'settled')
  ) THEN RAISE(ABORT,'invalid_transition') END;
  SELECT CASE WHEN NEW.state = 'void' AND OLD.state <> 'draft' AND (NEW.voided_by IS NULL OR NEW.void_by IS NULL OR NEW.voided_by = NEW.void_by)
  THEN RAISE(ABORT,'second_person_required') END;
END;
CREATE TRIGGER line_added BEFORE INSERT ON invoice_lines
WHEN EXISTS (SELECT 1 FROM invoices WHERE id = NEW.invoice_id AND state <> 'draft' AND snapshot IS NOT NULL) BEGIN SELECT RAISE(ABORT,'invoice_immutable'); END;
CREATE TRIGGER line_frozen BEFORE UPDATE ON invoice_lines BEGIN SELECT RAISE(ABORT,'invoice_immutable'); END;
CREATE TRIGGER line_keep BEFORE DELETE ON invoice_lines BEGIN SELECT RAISE(ABORT,'invoice_immutable'); END;

-- How money arrived. A bank transfer is verified like QRIS but reaches the bank directly, under the merchant name 'transfer'.
ALTER TABLE tenders ADD COLUMN channel TEXT GENERATED ALWAYS AS (CASE WHEN method = 'qris' AND merchant = 'transfer' THEN 'transfer' ELSE method END) VIRTUAL;
CREATE TRIGGER tender_frozen BEFORE UPDATE OF amount, method, merchant, reference, cash_given, change_given, drawer_id, branch_id ON tenders
WHEN OLD.state IN ('verified','unmatched','disputed') BEGIN SELECT RAISE(ABORT,'invoice_immutable'); END;
CREATE TRIGGER tender_step BEFORE UPDATE OF state ON tenders WHEN NEW.state <> OLD.state AND NOT (
  (OLD.state = 'pending' AND NEW.state IN ('verified','failed','unmatched'))
  OR (OLD.state = 'verified' AND NEW.state = 'disputed')
  OR (OLD.state = 'disputed' AND NEW.state = 'verified')
  OR (OLD.state = 'unmatched' AND NEW.state = 'verified')
) BEGIN SELECT RAISE(ABORT,'invalid_transition'); END;

-- A request is a pending refund without an approver. It already counts against the collected amount.
ALTER TABLE refunds ADD COLUMN service_charge INTEGER NOT NULL DEFAULT 0;
ALTER TABLE refunds ADD COLUMN payout TEXT NOT NULL DEFAULT 'original' CHECK (payout IN ('original','bank'));
ALTER TABLE refunds ADD COLUMN restock TEXT NOT NULL DEFAULT '[]';
ALTER TABLE refunds ADD COLUMN approved_at INTEGER;
CREATE INDEX refund_open ON refunds(branch_id, state) WHERE state = 'pending';
CREATE TRIGGER refund_step BEFORE UPDATE OF state ON refunds WHEN NEW.state <> OLD.state BEGIN
  SELECT CASE WHEN OLD.state <> 'pending' THEN RAISE(ABORT,'invalid_transition') END;
  SELECT CASE WHEN NEW.state = 'succeeded' AND (NEW.approved_by = '' OR NEW.approved_by = NEW.created_by) THEN RAISE(ABORT,'second_person_required') END;
END;
CREATE TRIGGER refund_frozen BEFORE UPDATE OF tender_id, invoice_id, amount, earned, tax, tip, service_charge, lines, created_by ON refunds BEGIN
  SELECT RAISE(ABORT,'invoice_immutable');
END;
CREATE TRIGGER refund_approver BEFORE UPDATE OF approved_by ON refunds WHEN NEW.approved_by = NEW.created_by BEGIN SELECT RAISE(ABORT,'second_person_required'); END;

-- Money kept after a late cancellation or no-show is only recognised once a person decides.
CREATE TABLE deposit_reviews (
  visit_id TEXT PRIMARY KEY NOT NULL REFERENCES visits(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  decision TEXT NOT NULL CHECK (decision IN ('keep','return')),
  reason TEXT NOT NULL,
  actor TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;

CREATE TRIGGER drawer_step BEFORE UPDATE OF state ON drawers WHEN NEW.state <> OLD.state BEGIN
  SELECT CASE WHEN OLD.state = 'closed' THEN RAISE(ABORT,'invalid_transition') END;
  SELECT CASE WHEN NEW.state = 'closed' AND COALESCE(NEW.variance, 1) <> 0 AND (NEW.closed_by IS NULL OR NEW.closed_by = NEW.counted_by) THEN RAISE(ABORT,'second_person_required') END;
END;
CREATE TRIGGER cash_open BEFORE INSERT ON cash_moves WHEN (SELECT state FROM drawers WHERE id = NEW.drawer_id) <> 'open' BEGIN SELECT RAISE(ABORT,'drawer_closed'); END;

-- Running balances at the end of each closed month, so a trial balance never reads the whole history.
CREATE TABLE period_balances (
  branch_id TEXT NOT NULL REFERENCES branches(id),
  month TEXT NOT NULL,
  account TEXT NOT NULL REFERENCES accounts(code),
  debit INTEGER NOT NULL,
  credit INTEGER NOT NULL,
  PRIMARY KEY (branch_id, month, account)
) STRICT, WITHOUT ROWID;
CREATE TRIGGER period_keep BEFORE UPDATE ON periods WHEN OLD.state = 'closed' BEGIN SELECT RAISE(ABORT,'period_closed'); END;

CREATE TRIGGER commission_rule_frozen BEFORE UPDATE ON commission_rules BEGIN SELECT RAISE(ABORT,'version_immutable'); END;
CREATE TRIGGER earning_locked BEFORE UPDATE ON earnings WHEN OLD.period_id IS NOT NULL BEGIN SELECT RAISE(ABORT,'period_locked'); END;
CREATE TRIGGER earning_keep BEFORE DELETE ON earnings BEGIN SELECT RAISE(ABORT,'period_locked'); END;
CREATE TRIGGER statement_keep BEFORE DELETE ON payout_statements BEGIN SELECT RAISE(ABORT,'period_locked'); END;
CREATE INDEX earning_open ON earnings(branch_id, date) WHERE period_id IS NULL;

ALTER TABLE memberships ADD COLUMN price INTEGER NOT NULL DEFAULT 0;
-- Part of the price already moved from liability to revenue.
ALTER TABLE memberships ADD COLUMN recognised INTEGER NOT NULL DEFAULT 0;
ALTER TABLE credit_accounts ADD COLUMN invoice_line_id TEXT REFERENCES invoice_lines(id);
CREATE UNIQUE INDEX credit_line ON credit_accounts(invoice_line_id) WHERE invoice_line_id IS NOT NULL;
CREATE INDEX package_use_visit ON package_uses(visit_id);

CREATE TRIGGER expense_step BEFORE UPDATE OF state ON expenses WHEN NEW.state <> OLD.state BEGIN
  SELECT CASE WHEN OLD.state <> 'submitted' THEN RAISE(ABORT,'invalid_transition') END;
  SELECT CASE WHEN NEW.state = 'approved' AND (NEW.decided_by IS NULL OR NEW.decided_by = NEW.created_by) THEN RAISE(ABORT,'second_person_required') END;
END;
CREATE TRIGGER expense_frozen BEFORE UPDATE OF amount, account, date, paid_from, created_by, invoice_reference ON expenses BEGIN SELECT RAISE(ABORT,'invoice_immutable'); END;
