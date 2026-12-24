-- Treatment room and care. Additive only: earlier code keeps working with these columns and tables.

-- 'team' forms are prerequisites that staff record themselves, for example a patch test.
ALTER TABLE form_templates ADD COLUMN audience TEXT NOT NULL DEFAULT 'client' CHECK (audience IN ('client','team'));

-- A supervisor's reasoned decision to start although something is missing. It names exactly what was
-- missing at that moment as {"form key": "latest intake id" or null}. A newer answer is not covered.
CREATE TABLE start_overrides (
  id TEXT PRIMARY KEY NOT NULL,
  visit_id TEXT NOT NULL REFERENCES visits(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  covers TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason <> ''),
  actor TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX override_visit ON start_overrides(visit_id);
CREATE TRIGGER override_frozen BEFORE UPDATE ON start_overrides BEGIN SELECT RAISE(ABORT,'version_immutable'); END;

-- Who handed which service to whom. The note may be private, so it is kept out of visit_events.
CREATE TABLE stage_handoffs (
  id TEXT PRIMARY KEY NOT NULL,
  visit_id TEXT NOT NULL REFERENCES visits(id),
  item_id TEXT NOT NULL REFERENCES visit_items(id),
  stage_id TEXT REFERENCES visit_stages(id),
  from_staff_id TEXT REFERENCES staff(id),
  to_staff_id TEXT NOT NULL REFERENCES staff(id),
  note TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX handoff_visit ON stage_handoffs(visit_id, at);

-- Reset tasks for each kind of unit in an outlet. Without a row a single general task applies.
CREATE TABLE reset_plans (
  branch_id TEXT NOT NULL REFERENCES branches(id),
  kind TEXT NOT NULL CHECK (kind IN ('chair','basin','station','room','device')),
  -- [{id, label_id, label_en}]
  tasks TEXT NOT NULL,
  mandatory INTEGER NOT NULL DEFAULT 1 CHECK (mandatory IN (0,1)),
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (branch_id, kind)
) STRICT;

ALTER TABLE cases ADD COLUMN due_on TEXT;
CREATE INDEX case_visit ON cases(visit_id);

-- A locked session answers nothing except unlock and sign out, also after a reload.
ALTER TABLE sessions ADD COLUMN locked_at INTEGER;

-- What someone agreed to never changes. A merge may only move the row to the surviving client.
CREATE TRIGGER consent_frozen BEFORE UPDATE OF purpose, granted, document, locale, actor, origin_client_id, at ON consents BEGIN
  SELECT RAISE(ABORT,'consent_immutable');
END;
-- Answers stay as they were given. Erasure may only replace them with an empty record.
CREATE TRIGGER intake_answers BEFORE UPDATE OF answers, template_id, submitted_by, submitted_at ON intakes WHEN NEW.answers <> '{}' BEGIN
  SELECT RAISE(ABORT,'version_immutable');
END;
