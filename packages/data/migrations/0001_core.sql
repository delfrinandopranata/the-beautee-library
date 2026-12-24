-- Core: organisation, outlets, identity, permissions, audit, outbox. All instants are UTC epoch seconds.
CREATE TABLE org (
  id TEXT PRIMARY KEY CHECK (id = 'org'),
  name TEXT NOT NULL,
  -- Bumped by every change that affects availability, and checked inside each reservation write.
  scheduling_rev INTEGER NOT NULL DEFAULT 1,
  travel_minutes INTEGER NOT NULL DEFAULT 60 CHECK (travel_minutes BETWEEN 0 AND 1440),
  scope TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE TABLE branches (
  id TEXT PRIMARY KEY NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  time_zone TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'IDR' CHECK (currency = 'IDR'),
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  map_url TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  directions_id TEXT NOT NULL DEFAULT '',
  directions_en TEXT NOT NULL DEFAULT '',
  access_id TEXT NOT NULL DEFAULT '',
  access_en TEXT NOT NULL DEFAULT '',
  slot_minutes INTEGER NOT NULL DEFAULT 15 CHECK (slot_minutes IN (5,10,15,20,30,60)),
  lead_minutes INTEGER NOT NULL DEFAULT 60 CHECK (lead_minutes BETWEEN 0 AND 20160),
  horizon_days INTEGER NOT NULL DEFAULT 60 CHECK (horizon_days BETWEEN 1 AND 365),
  transition_minutes INTEGER NOT NULL DEFAULT 5 CHECK (transition_minutes BETWEEN 0 AND 120),
  hold_seconds INTEGER NOT NULL DEFAULT 300 CHECK (hold_seconds BETWEEN 60 AND 1800),
  tax_bps INTEGER NOT NULL DEFAULT 0 CHECK (tax_bps BETWEEN 0 AND 5000),
  tax_inclusive INTEGER NOT NULL DEFAULT 1 CHECK (tax_inclusive IN (0,1)),
  receipt_footer_id TEXT NOT NULL DEFAULT '',
  receipt_footer_en TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','closed')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE TABLE branch_hours (
  branch_id TEXT NOT NULL REFERENCES branches(id),
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  opens INTEGER NOT NULL CHECK (opens BETWEEN 0 AND 1439),
  closes INTEGER NOT NULL CHECK (closes BETWEEN 1 AND 1440),
  PRIMARY KEY (branch_id, weekday, opens),
  CHECK (opens < closes)
) STRICT;
CREATE TABLE branch_closures (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  date_from TEXT NOT NULL,
  date_to TEXT NOT NULL,
  reason_id TEXT NOT NULL DEFAULT '',
  reason_en TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK (date_from <= date_to)
) STRICT;
CREATE INDEX closure_dates ON branch_closures(branch_id, date_to);
CREATE TABLE branch_features (
  branch_id TEXT NOT NULL REFERENCES branches(id),
  feature TEXT NOT NULL CHECK (feature IN ('online_booking','walk_ins','deposits','photos','marketing','integrations','stored_value')),
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  PRIMARY KEY (branch_id, feature)
) STRICT;

CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('staff','client')),
  handle TEXT NOT NULL,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  totp_secret TEXT,
  totp_step INTEGER NOT NULL DEFAULT 0,
  locale TEXT NOT NULL DEFAULT 'id' CHECK (locale IN ('id','en')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended')),
  lock_hash TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (kind, handle)
) STRICT;
CREATE TABLE recovery_codes (
  user_id TEXT NOT NULL REFERENCES users(id),
  code_hash TEXT NOT NULL,
  used_at INTEGER,
  PRIMARY KEY (user_id, code_hash)
) STRICT;
-- Owner grants cover every outlet and carry no branch. Every other role names one.
CREATE TABLE grants (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN ('owner','manager','reception','practitioner','stock','finance')),
  branch_id TEXT REFERENCES branches(id),
  created_by TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK ((role = 'owner') = (branch_id IS NULL))
) STRICT;
CREATE UNIQUE INDEX grant_unique ON grants(user_id, role, COALESCE(branch_id, ''));
CREATE TABLE invites (
  id TEXT PRIMARY KEY NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('staff','reset')),
  handle TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  roles TEXT NOT NULL DEFAULT '[]',
  user_id TEXT REFERENCES users(id),
  staff_id TEXT,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  revoked_at INTEGER,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE TABLE sessions (
  id TEXT PRIMARY KEY NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id),
  csrf TEXT NOT NULL,
  device TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  rotated_at INTEGER NOT NULL DEFAULT (unixepoch()),
  seen_at INTEGER NOT NULL DEFAULT (unixepoch()),
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
) STRICT;
CREATE INDEX session_user ON sessions(user_id, revoked_at);
CREATE TABLE rate_limits (
  bucket TEXT NOT NULL,
  window INTEGER NOT NULL,
  hits INTEGER NOT NULL,
  PRIMARY KEY (bucket, window)
) STRICT, WITHOUT ROWID;
CREATE TABLE idempotency (
  actor TEXT NOT NULL,
  key TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  status INTEGER NOT NULL,
  response TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (actor, key)
) STRICT, WITHOUT ROWID;
CREATE INDEX idempotency_age ON idempotency(created_at);
CREATE TABLE audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  request_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  branch_id TEXT,
  action TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '{}'
) STRICT;
CREATE INDEX audit_branch ON audit(branch_id, id);
CREATE INDEX audit_target ON audit(target, id);
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT,'audit_immutable'); END;
CREATE TABLE outbox (
  id TEXT PRIMARY KEY NOT NULL,
  topic TEXT NOT NULL,
  branch_id TEXT,
  -- Identifiers only. Names, phone numbers and notes are read again at dispatch.
  payload TEXT NOT NULL DEFAULT '{}',
  dedupe TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','leased','sent','dead','suppressed','superseded')),
  attempts INTEGER NOT NULL DEFAULT 0,
  due_at INTEGER NOT NULL DEFAULT (unixepoch()),
  lease_until INTEGER,
  lease_by TEXT,
  last_error TEXT,
  delivery_id TEXT,
  request_id TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  done_at INTEGER
) STRICT;
CREATE INDEX outbox_due ON outbox(state, due_at);
CREATE TABLE notifications (
  id TEXT PRIMARY KEY NOT NULL,
  -- Delivery identifier. A repeated dispatch of one event cannot create a second notice.
  event_id TEXT NOT NULL UNIQUE,
  user_id TEXT REFERENCES users(id),
  client_id TEXT,
  visit_id TEXT,
  branch_id TEXT,
  audience TEXT NOT NULL CHECK (audience IN ('client','staff','desk')),
  kind TEXT NOT NULL,
  params TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  read_at INTEGER,
  -- Set when the desk forwards the message by hand, for example through WhatsApp.
  handled_at INTEGER,
  handled_by TEXT
) STRICT;
CREATE INDEX notice_client ON notifications(client_id, created_at);
CREATE INDEX notice_user ON notifications(user_id, created_at);
CREATE INDEX notice_desk ON notifications(branch_id, audience, handled_at);
CREATE TABLE usage_daily (
  day TEXT NOT NULL,
  metric TEXT NOT NULL,
  value INTEGER NOT NULL,
  PRIMARY KEY (day, metric)
) STRICT, WITHOUT ROWID;

-- INSERT INTO guard SELECT 'code', <condition> aborts the whole batch when the condition is false.
-- Nothing is ever stored here.
CREATE TABLE guard (code TEXT NOT NULL, ok INTEGER) STRICT;
CREATE TRIGGER guard_check BEFORE INSERT ON guard BEGIN
  SELECT CASE WHEN NEW.ok IS NULL OR NEW.ok = 0 THEN RAISE(ABORT,'precondition_failed') END;
  SELECT RAISE(IGNORE);
END;
