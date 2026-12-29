-- Permits, contracts, insurance and certificates of an outlet, or of someone who works there, and the last day each is good.
CREATE TABLE expiry_dates (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  kind TEXT NOT NULL CHECK (kind IN ('permit','contract','insurance','certificate','other')),
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  -- Whose it is. Without a name it belongs to the outlet.
  user_id TEXT REFERENCES users(id),
  runs_out TEXT NOT NULL,
  remind_days INTEGER NOT NULL CHECK (remind_days BETWEEN 0 AND 365),
  remind_on TEXT NOT NULL,
  -- The day of the next notice. Empty once the last one has gone out.
  tell_on TEXT,
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 300),
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  removed_at INTEGER
) STRICT;
CREATE INDEX expiry_open ON expiry_dates(branch_id, runs_out) WHERE removed_at IS NULL;
CREATE INDEX expiry_tell ON expiry_dates(tell_on) WHERE tell_on IS NOT NULL;
