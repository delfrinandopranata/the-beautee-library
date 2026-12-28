-- Money that left the bank for an expense or a delivery that was booked as not paid yet. A bill can be paid in parts.
CREATE TABLE bill_payments (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  kind TEXT NOT NULL CHECK (kind IN ('expense','receipt')),
  source_id TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  date TEXT NOT NULL,
  reference TEXT NOT NULL DEFAULT '',
  paid_by TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX bill_payment_source ON bill_payments(source_id);
-- A payment follows the books: it is undone there, never changed here.
CREATE TRIGGER bill_payment_frozen BEFORE UPDATE ON bill_payments BEGIN SELECT RAISE(ABORT,'invoice_immutable'); END;
CREATE TRIGGER bill_payment_keep BEFORE DELETE ON bill_payments BEGIN SELECT RAISE(ABORT,'invoice_immutable'); END;
-- Goods that went back lower what is owed for the delivery they came with.
CREATE INDEX move_returned ON stock_moves(lot_id, at) WHERE kind = 'supplier_return';
CREATE INDEX move_received ON stock_moves(lot_id, at) WHERE kind = 'receive';
