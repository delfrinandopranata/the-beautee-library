-- What an outlet wants to sell in a month. It holds for the months after it too, until a later row; 0 means no target from then on.
CREATE TABLE sales_targets (
  branch_id TEXT NOT NULL REFERENCES branches(id),
  month TEXT NOT NULL CHECK (month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  amount INTEGER NOT NULL CHECK (amount >= 0),
  set_by TEXT NOT NULL REFERENCES users(id),
  set_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (branch_id, month)
) STRICT, WITHOUT ROWID;
