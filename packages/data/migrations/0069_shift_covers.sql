-- Someone in the team looks for a colleague to take over one shift. The hours move only once a manager agrees.
CREATE TABLE shift_covers (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  staff_id TEXT NOT NULL REFERENCES staff(id),
  date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','offered','approved','declined','withdrawn')),
  taker_id TEXT REFERENCES staff(id),
  -- The shift as it was when the colleague offered. Another shift is not what they agreed to.
  hours TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  decided_by TEXT REFERENCES users(id),
  decided_at INTEGER,
  CHECK ((state = 'open' AND taker_id IS NULL) OR (state IN ('offered','approved') AND taker_id IS NOT NULL) OR state IN ('declined','withdrawn')),
  CHECK (taker_id IS NULL OR taker_id <> staff_id)
) STRICT;
CREATE UNIQUE INDEX shift_cover_live ON shift_covers(branch_id, date, staff_id) WHERE state IN ('open','offered');
