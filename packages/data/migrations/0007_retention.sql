CREATE TABLE client_merges (
  id TEXT PRIMARY KEY NOT NULL,
  from_client_id TEXT NOT NULL REFERENCES clients(id),
  into_client_id TEXT NOT NULL REFERENCES clients(id),
  reason TEXT NOT NULL,
  -- Row identifiers that moved, so the merge can be explained or undone.
  moved TEXT NOT NULL,
  actor TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK (from_client_id <> into_client_id)
) STRICT;
CREATE TABLE duplicate_dismissals (
  a TEXT NOT NULL REFERENCES clients(id),
  b TEXT NOT NULL REFERENCES clients(id),
  actor TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (a, b),
  CHECK (a < b)
) STRICT;
CREATE TABLE campaigns (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  kind TEXT NOT NULL CHECK (kind IN ('rebooking','missed_visit','offer')),
  name TEXT NOT NULL,
  message_id TEXT NOT NULL,
  message_en TEXT NOT NULL,
  promotion_id TEXT REFERENCES promotions(id),
  segment TEXT NOT NULL DEFAULT '{}',
  min_gap_days INTEGER NOT NULL DEFAULT 30 CHECK (min_gap_days BETWEEN 1 AND 365),
  send_at INTEGER,
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','scheduled','sending','done','stopped')),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE campaign_sends (
  campaign_id TEXT NOT NULL REFERENCES campaigns(id),
  client_id TEXT NOT NULL REFERENCES clients(id),
  state TEXT NOT NULL CHECK (state IN ('queued','sent','suppressed')),
  reason TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (campaign_id, client_id)
) STRICT;
CREATE INDEX send_client ON campaign_sends(client_id, state, at);
CREATE TABLE referral_codes (
  client_id TEXT PRIMARY KEY NOT NULL REFERENCES clients(id),
  code TEXT NOT NULL UNIQUE COLLATE NOCASE
) STRICT;
CREATE TABLE referrals (
  id TEXT PRIMARY KEY NOT NULL,
  referrer_id TEXT NOT NULL REFERENCES clients(id),
  referred_id TEXT NOT NULL UNIQUE REFERENCES clients(id),
  visit_id TEXT REFERENCES visits(id),
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','rewarded','rejected')),
  reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK (referrer_id <> referred_id)
) STRICT;
CREATE TABLE saved_reports (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  definition TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE privacy_requests (
  id TEXT PRIMARY KEY NOT NULL,
  client_id TEXT NOT NULL REFERENCES clients(id),
  kind TEXT NOT NULL CHECK (kind IN ('access','correction','deletion')),
  detail TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','verified','done','declined')),
  verified_by TEXT,
  assignee_id TEXT REFERENCES users(id),
  due_at INTEGER NOT NULL,
  outcome TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  done_at INTEGER
) STRICT;
CREATE INDEX privacy_open ON privacy_requests(state, due_at);
CREATE TABLE retention_rules (
  subject TEXT PRIMARY KEY NOT NULL CHECK (subject IN ('intakes','care_notes','photos','sessions','idempotency','notifications','guest_links','expired_holds')),
  days INTEGER NOT NULL CHECK (days BETWEEN 1 AND 3650),
  updated_by TEXT NOT NULL DEFAULT 'system'
) STRICT;
INSERT INTO retention_rules (subject, days) VALUES
 ('sessions',30),('idempotency',14),('notifications',180),('guest_links',30),('expired_holds',7);
CREATE TABLE recovery_drills (
  id TEXT PRIMARY KEY NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER NOT NULL,
  source_release TEXT NOT NULL,
  checks TEXT NOT NULL,
  passed INTEGER NOT NULL CHECK (passed IN (0,1)),
  actor TEXT NOT NULL
) STRICT;
