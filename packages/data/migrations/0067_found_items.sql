-- What clients leave behind at an outlet, until it is handed back or given away.
CREATE TABLE found_items (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  what TEXT NOT NULL CHECK (length(what) BETWEEN 1 AND 120),
  place TEXT NOT NULL DEFAULT '' CHECK (length(place) <= 80),
  found_on TEXT NOT NULL,
  client_id TEXT REFERENCES clients(id),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  state TEXT NOT NULL DEFAULT 'kept' CHECK (state IN ('kept','returned','gone')),
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  ended_at INTEGER,
  ended_by TEXT REFERENCES users(id),
  CHECK ((state = 'kept') = (ended_at IS NULL))
) STRICT;
CREATE INDEX found_kept ON found_items(branch_id, found_on) WHERE state = 'kept';
CREATE INDEX found_ended ON found_items(branch_id, ended_at) WHERE state <> 'kept';
CREATE INDEX found_client ON found_items(client_id) WHERE client_id IS NOT NULL;
