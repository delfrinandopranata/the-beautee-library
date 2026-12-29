-- What the team of an outlet should know for a while. A note is never edited: a correction is a new note, so "read" means this text.
CREATE TABLE team_notes (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 600),
  last_day TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  removed_at INTEGER,
  removed_by TEXT REFERENCES users(id)
) STRICT;
CREATE INDEX team_note_current ON team_notes(branch_id, last_day) WHERE removed_at IS NULL;
CREATE TRIGGER team_note_fixed BEFORE UPDATE OF body, branch_id, last_day, created_by ON team_notes BEGIN
  SELECT RAISE(ABORT, 'version_immutable');
END;
CREATE TABLE team_note_reads (
  note_id TEXT NOT NULL REFERENCES team_notes(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (note_id, user_id)
) STRICT, WITHOUT ROWID;
