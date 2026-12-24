CREATE TABLE client_preferences (
  client_id TEXT NOT NULL REFERENCES clients(id),
  key TEXT NOT NULL CHECK (key IN ('products','communication','accessibility','quiet','other')),
  value TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (client_id, key)
) STRICT;
CREATE TABLE form_templates (
  id TEXT PRIMARY KEY NOT NULL,
  key TEXT NOT NULL,
  number INTEGER NOT NULL,
  title_id TEXT NOT NULL,
  title_en TEXT NOT NULL,
  -- [{id,type,label_id,label_en,options?,required,restricted,flag?,show_if?}]
  questions TEXT NOT NULL,
  -- When true, answers to an earlier version must be reviewed again.
  re_review INTEGER NOT NULL DEFAULT 1 CHECK (re_review IN (0,1)),
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','published')),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (key, number)
) STRICT;
CREATE TRIGGER form_frozen BEFORE UPDATE ON form_templates WHEN OLD.state = 'published' BEGIN
  SELECT RAISE(ABORT,'version_immutable');
END;
CREATE TABLE service_requirements (
  service_id TEXT NOT NULL REFERENCES services(id),
  form_key TEXT NOT NULL,
  -- A review remains valid for this many days. Zero requires one per visit.
  valid_days INTEGER NOT NULL DEFAULT 0 CHECK (valid_days BETWEEN 0 AND 730),
  PRIMARY KEY (service_id, form_key)
) STRICT;
CREATE TABLE intakes (
  id TEXT PRIMARY KEY NOT NULL,
  client_id TEXT NOT NULL REFERENCES clients(id),
  visit_id TEXT NOT NULL REFERENCES visits(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  template_id TEXT NOT NULL REFERENCES form_templates(id),
  answers TEXT NOT NULL,
  flagged TEXT NOT NULL DEFAULT '[]',
  submitted_by TEXT NOT NULL,
  submitted_at INTEGER NOT NULL DEFAULT (unixepoch()),
  review TEXT NOT NULL DEFAULT 'pending' CHECK (review IN ('pending','reviewed','deferred','superseded')),
  review_note TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT,
  reviewed_at INTEGER
) STRICT;
CREATE INDEX intake_client ON intakes(client_id, submitted_at);
CREATE INDEX intake_visit ON intakes(visit_id);
CREATE TABLE consents (
  id TEXT PRIMARY KEY NOT NULL,
  client_id TEXT NOT NULL REFERENCES clients(id),
  visit_id TEXT REFERENCES visits(id),
  purpose TEXT NOT NULL CHECK (purpose IN ('terms','private_photo','portfolio','marketing','testimonial')),
  granted INTEGER NOT NULL CHECK (granted IN (0,1)),
  document TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'id',
  actor TEXT NOT NULL,
  -- Kept when two client records are merged, so provenance survives.
  origin_client_id TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX consent_current ON consents(client_id, purpose, at);
CREATE TRIGGER consent_history BEFORE DELETE ON consents BEGIN SELECT RAISE(ABORT,'consent_immutable'); END;
CREATE TABLE photos (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  client_id TEXT REFERENCES clients(id),
  visit_id TEXT REFERENCES visits(id),
  staff_id TEXT REFERENCES staff(id),
  parent_id TEXT REFERENCES photos(id),
  kind TEXT NOT NULL CHECK (kind IN ('before','after','reference','portfolio')),
  state TEXT NOT NULL DEFAULT 'private' CHECK (state IN ('private','approved','published','withdrawn','deleted')),
  storage_key TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg','image/png','image/webp')),
  bytes INTEGER NOT NULL,
  alt_id TEXT NOT NULL DEFAULT '',
  alt_en TEXT NOT NULL DEFAULT '',
  -- Rights statement for portfolio work without a client record.
  rights TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  removed_at INTEGER
) STRICT;
CREATE INDEX photo_client ON photos(client_id);
CREATE INDEX photo_staff ON photos(staff_id, state);
CREATE TABLE care_grants (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  client_id TEXT NOT NULL REFERENCES clients(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  purpose TEXT NOT NULL,
  granted_by TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
) STRICT;
CREATE INDEX care_grant_user ON care_grants(user_id, client_id);
CREATE TABLE visit_stages (
  id TEXT PRIMARY KEY NOT NULL,
  visit_id TEXT NOT NULL REFERENCES visits(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  item_id TEXT NOT NULL REFERENCES visit_items(id),
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL,
  name_id TEXT NOT NULL,
  name_en TEXT NOT NULL,
  planned_minutes INTEGER NOT NULL,
  hands_on INTEGER NOT NULL DEFAULT 1 CHECK (hands_on IN (0,1)),
  state TEXT NOT NULL DEFAULT 'planned' CHECK (state IN ('planned','active','paused','complete')),
  staff_id TEXT REFERENCES staff(id),
  started_at INTEGER,
  paused_at INTEGER,
  paused_seconds INTEGER NOT NULL DEFAULT 0,
  completed_at INTEGER,
  completed_by TEXT,
  handover TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (visit_id, item_id, seq)
) STRICT;
CREATE INDEX stage_branch ON visit_stages(branch_id, started_at);
CREATE TRIGGER stage_guard BEFORE UPDATE OF state ON visit_stages WHEN NEW.state <> OLD.state BEGIN
  SELECT CASE WHEN NOT (
    (OLD.state = 'planned' AND NEW.state = 'active')
    OR (OLD.state = 'active' AND NEW.state IN ('paused','complete'))
    OR (OLD.state = 'paused' AND NEW.state = 'active')
  ) THEN RAISE(ABORT,'invalid_transition') END;
END;
CREATE TABLE care_notes (
  id TEXT PRIMARY KEY NOT NULL,
  thread_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  client_id TEXT NOT NULL REFERENCES clients(id),
  visit_id TEXT NOT NULL REFERENCES visits(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  kind TEXT NOT NULL CHECK (kind IN ('formula','outcome','note')),
  body TEXT NOT NULL,
  author TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (thread_id, number)
) STRICT;
CREATE INDEX care_client ON care_notes(client_id, at);
CREATE TRIGGER care_note_history BEFORE UPDATE OF body, author, number, at ON care_notes
WHEN NEW.body <> '[redacted]' BEGIN SELECT RAISE(ABORT,'note_immutable'); END;
CREATE TABLE resets (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  resource_id TEXT NOT NULL REFERENCES resources(id),
  visit_id TEXT REFERENCES visits(id),
  mandatory INTEGER NOT NULL DEFAULT 1 CHECK (mandatory IN (0,1)),
  tasks TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','done')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  done_at INTEGER,
  done_by TEXT,
  UNIQUE (visit_id, resource_id)
) STRICT;
CREATE INDEX reset_open ON resets(branch_id, state, resource_id);
CREATE TABLE cases (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  visit_id TEXT NOT NULL REFERENCES visits(id),
  client_id TEXT REFERENCES clients(id),
  summary TEXT NOT NULL,
  origin TEXT NOT NULL DEFAULT 'desk' CHECK (origin IN ('desk','review','client')),
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','in_progress','resolved')),
  assignee_id TEXT REFERENCES users(id),
  redo_visit_id TEXT REFERENCES visits(id),
  credit_account_id TEXT,
  outcome TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  resolved_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE INDEX case_open ON cases(branch_id, state);
CREATE TABLE case_notes (
  id TEXT PRIMARY KEY NOT NULL,
  case_id TEXT NOT NULL REFERENCES cases(id),
  body TEXT NOT NULL,
  author TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE TABLE reviews (
  id TEXT PRIMARY KEY NOT NULL,
  visit_id TEXT NOT NULL UNIQUE REFERENCES visits(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  client_id TEXT NOT NULL REFERENCES clients(id),
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body TEXT NOT NULL DEFAULT '',
  private INTEGER NOT NULL CHECK (private IN (0,1)),
  display_name TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','hidden')),
  moderated_by TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK (NOT (private = 1 AND state = 'approved'))
) STRICT;
CREATE INDEX review_public ON reviews(branch_id, state, created_at);
