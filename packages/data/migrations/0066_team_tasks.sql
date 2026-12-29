-- What someone in the team has to do by a day. A task is never edited: it is taken away and written again.
CREATE TABLE team_tasks (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 300),
  due TEXT NOT NULL,
  -- Without a name it is for whoever gets to it first.
  assignee TEXT REFERENCES users(id),
  repeats TEXT NOT NULL DEFAULT 'no' CHECK (repeats IN ('no','day','week','month')),
  -- The first day of a repeated task, so that one from the 31st returns to the 31st after a shorter month.
  first_due TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  done_at INTEGER,
  done_by TEXT REFERENCES users(id),
  removed_at INTEGER,
  removed_by TEXT REFERENCES users(id)
) STRICT;
CREATE INDEX team_task_open ON team_tasks(branch_id, due) WHERE done_at IS NULL AND removed_at IS NULL;
CREATE INDEX team_task_done ON team_tasks(branch_id, done_at) WHERE done_at IS NOT NULL;
CREATE TRIGGER team_task_fixed BEFORE UPDATE OF body, branch_id, due, assignee, repeats, created_by ON team_tasks BEGIN
  SELECT RAISE(ABORT, 'version_immutable');
END;
