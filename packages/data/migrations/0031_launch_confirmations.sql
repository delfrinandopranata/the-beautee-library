-- Two things before a first opening that the app cannot check by itself: that a qualified person read the
-- forms and the privacy text, and whom to call when something breaks. Someone says so, with a name.
CREATE TABLE launch_confirmations (
  branch_id TEXT NOT NULL REFERENCES branches(id),
  step TEXT NOT NULL CHECK (step IN ('wording','recovery')),
  who TEXT NOT NULL CHECK (length(who) BETWEEN 2 AND 200),
  actor TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (branch_id, step)
) STRICT;
