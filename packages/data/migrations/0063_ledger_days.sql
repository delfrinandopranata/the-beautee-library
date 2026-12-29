-- What each account gained or lost on a day, so that a report over months reads days and not every booking.
-- A posted journal never changes, so adding it once when it is posted keeps these sums exact.
CREATE TABLE ledger_days (
  branch_id TEXT NOT NULL REFERENCES branches(id),
  date TEXT NOT NULL,
  account TEXT NOT NULL REFERENCES accounts(code),
  -- Credit less debit.
  amount INTEGER NOT NULL,
  PRIMARY KEY (branch_id, date, account)
) STRICT, WITHOUT ROWID;
INSERT INTO ledger_days (branch_id, date, account, amount)
  SELECT j.branch_id, j.date, e.account, SUM(e.credit) - SUM(e.debit) FROM journals j JOIN entries e ON e.journal_id = j.id WHERE j.posted = 1 GROUP BY j.branch_id, j.date, e.account;
CREATE TRIGGER journal_day AFTER UPDATE OF posted ON journals WHEN OLD.posted = 0 AND NEW.posted = 1 BEGIN
  INSERT INTO ledger_days (branch_id, date, account, amount)
    SELECT NEW.branch_id, NEW.date, account, SUM(credit) - SUM(debit) FROM entries WHERE journal_id = NEW.id GROUP BY account
    ON CONFLICT (branch_id, date, account) DO UPDATE SET amount = amount + excluded.amount;
END;
