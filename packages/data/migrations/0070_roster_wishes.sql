-- Days on which someone in the team would rather not work. A wish for whoever plans the roster, it changes no hours.
CREATE TABLE roster_wishes (
  staff_id TEXT NOT NULL REFERENCES staff(id),
  date TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (staff_id, date)
) STRICT, WITHOUT ROWID;
