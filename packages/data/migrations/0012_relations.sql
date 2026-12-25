-- Client relations, reviews, reports and privacy. Additive only.

-- Digits of a phone number with a leading 0 read as 62. Used to suggest duplicates, never to merge them.
CREATE INDEX client_phone_key ON clients(
  CASE WHEN substr(replace(replace(replace(phone,' ',''),'-',''),'+',''),1,1) = '0'
    THEN '62' || substr(replace(replace(replace(phone,' ',''),'-',''),'+',''),2)
    ELSE replace(replace(replace(phone,' ',''),'-',''),'+','') END
);
CREATE INDEX client_email ON clients(email) WHERE email <> '';
CREATE INDEX client_merged ON clients(merged_into) WHERE merged_into IS NOT NULL;
CREATE INDEX visit_relation ON visits(branch_id, state, client_id, completed_at, source);
CREATE INDEX visit_closed ON visits(branch_id, completed_at) WHERE completed_at IS NOT NULL;
CREATE INDEX tender_verified ON tenders(branch_id, verified_at);
CREATE INDEX case_client ON cases(client_id, state);
CREATE INDEX merge_into ON client_merges(into_client_id, at);
CREATE INDEX merge_from ON client_merges(from_client_id);
CREATE INDEX privacy_client ON privacy_requests(client_id, created_at);
CREATE INDEX notice_age ON notifications(created_at);
CREATE INDEX link_age ON guest_links(expires_at);
CREATE INDEX session_age ON sessions(expires_at);
CREATE INDEX report_owner ON saved_reports(user_id, name);
CREATE INDEX promo_use_time ON promo_uses(promotion_id, at);

CREATE TABLE client_tags (
  client_id TEXT NOT NULL REFERENCES clients(id),
  tag TEXT NOT NULL CHECK (length(tag) BETWEEN 1 AND 40),
  actor TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (client_id, tag)
) STRICT;
CREATE INDEX tag_clients ON client_tags(tag, client_id);
-- Everyday remarks for the desk. Treatment notes live in care_notes and never here.
CREATE TABLE client_notes (
  id TEXT PRIMARY KEY NOT NULL,
  client_id TEXT NOT NULL REFERENCES clients(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  body TEXT NOT NULL,
  author TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX client_note_list ON client_notes(client_id, branch_id, at);

-- Day and month only, given for birthday greetings and for nothing else. Withdrawal blanks the date.
CREATE TABLE birthday_consents (
  id TEXT PRIMARY KEY NOT NULL,
  client_id TEXT NOT NULL REFERENCES clients(id),
  granted INTEGER NOT NULL CHECK (granted IN (0,1)),
  month INTEGER CHECK (month BETWEEN 1 AND 12),
  day INTEGER CHECK (day BETWEEN 1 AND 31),
  document TEXT NOT NULL,
  actor TEXT NOT NULL,
  origin_client_id TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX birthday_client ON birthday_consents(client_id, at);
CREATE INDEX birthday_date ON birthday_consents(month, day) WHERE month IS NOT NULL;

ALTER TABLE points ADD COLUMN settled_at INTEGER;
CREATE INDEX points_expiring ON points(expires_at) WHERE kind = 'earn' AND settled_at IS NULL;

ALTER TABLE campaigns ADD COLUMN approved_by TEXT;
ALTER TABLE campaigns ADD COLUMN approved_at INTEGER;
CREATE INDEX campaign_due ON campaigns(state, send_at);
CREATE INDEX campaign_branch ON campaigns(branch_id, created_at);
CREATE TABLE outreach_settings (
  branch_id TEXT PRIMARY KEY NOT NULL REFERENCES branches(id),
  -- Local minutes of the day between which nothing is sent. The range may cross midnight.
  quiet_from INTEGER NOT NULL DEFAULT 1200 CHECK (quiet_from BETWEEN 0 AND 1439),
  quiet_to INTEGER NOT NULL DEFAULT 540 CHECK (quiet_to BETWEEN 0 AND 1439),
  gap_days INTEGER NOT NULL DEFAULT 14 CHECK (gap_days BETWEEN 1 AND 365),
  referral_reward INTEGER NOT NULL DEFAULT 0 CHECK (referral_reward BETWEEN 0 AND 10000000),
  referral_min_sale INTEGER NOT NULL DEFAULT 0 CHECK (referral_min_sale >= 0),
  referral_per_year INTEGER NOT NULL DEFAULT 10 CHECK (referral_per_year BETWEEN 1 AND 100),
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE TABLE followup_rules (
  branch_id TEXT NOT NULL REFERENCES branches(id),
  kind TEXT NOT NULL CHECK (kind IN ('checkin','rebooking','missed_visit','birthday')),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0,1)),
  -- Days after the visit. Rebooking counts from the date the service recommends.
  days INTEGER NOT NULL DEFAULT 1 CHECK (days BETWEEN 0 AND 60),
  message_id TEXT NOT NULL,
  message_en TEXT NOT NULL,
  PRIMARY KEY (branch_id, kind)
) STRICT;
-- Every optional message to a client, from a campaign or a follow-up. Consent is checked again when it leaves.
CREATE TABLE outreach (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  client_id TEXT NOT NULL REFERENCES clients(id),
  kind TEXT NOT NULL CHECK (kind IN ('campaign','checkin','rebooking','missed_visit','birthday')),
  campaign_id TEXT REFERENCES campaigns(id),
  visit_id TEXT REFERENCES visits(id),
  dedupe TEXT NOT NULL UNIQUE,
  due_at INTEGER NOT NULL,
  -- 'ready' waits for a person at the desk to pass it on by hand.
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','ready','sent','stopped')),
  reason TEXT NOT NULL DEFAULT '',
  ready_at INTEGER,
  sent_at INTEGER,
  sent_by TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX outreach_due ON outreach(state, due_at);
CREATE INDEX outreach_branch ON outreach(branch_id, state, ready_at);
CREATE INDEX outreach_client ON outreach(client_id, state, sent_at);
CREATE INDEX outreach_campaign ON outreach(campaign_id, state);
CREATE INDEX outreach_visit ON outreach(visit_id);
CREATE TRIGGER outreach_consent BEFORE UPDATE OF state ON outreach WHEN NEW.state IN ('ready','sent') BEGIN
  SELECT CASE WHEN COALESCE((SELECT granted FROM consents WHERE client_id = NEW.client_id AND purpose = 'marketing' ORDER BY at DESC, rowid DESC LIMIT 1),0) = 0
  THEN RAISE(ABORT,'consent_missing') END;
END;

CREATE TABLE review_decisions (
  id TEXT PRIMARY KEY NOT NULL,
  review_id TEXT NOT NULL REFERENCES reviews(id),
  state TEXT NOT NULL CHECK (state IN ('approved','hidden')),
  -- There is deliberately no reason for a low rating.
  reason TEXT NOT NULL DEFAULT '' CHECK (reason IN ('','personal_data','abusive','not_about_visit','client_asked')),
  note TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK (state = 'approved' OR (reason <> '' AND length(note) >= 5))
) STRICT;
CREATE INDEX review_decision_list ON review_decisions(review_id, at);
CREATE TRIGGER review_decision_keep BEFORE UPDATE OF review_id, state, reason, actor, at ON review_decisions BEGIN SELECT RAISE(ABORT,'review_reason_required'); END;
CREATE TRIGGER review_hidden_reason BEFORE UPDATE OF state ON reviews WHEN NEW.state = 'hidden' BEGIN
  SELECT CASE WHEN COALESCE((SELECT state FROM review_decisions WHERE review_id = NEW.id ORDER BY at DESC, id DESC LIMIT 1),'') <> 'hidden'
  THEN RAISE(ABORT,'review_reason_required') END;
END;
CREATE TRIGGER review_completed BEFORE INSERT ON reviews BEGIN
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM visits WHERE id = NEW.visit_id AND state = 'completed' AND client_id = NEW.client_id AND branch_id = NEW.branch_id)
  THEN RAISE(ABORT,'visit_not_completed') END;
END;

ALTER TABLE referrals ADD COLUMN branch_id TEXT REFERENCES branches(id);
ALTER TABLE referrals ADD COLUMN credit_account_id TEXT REFERENCES credit_accounts(id);
ALTER TABLE referrals ADD COLUMN invoice_id TEXT REFERENCES invoices(id);
ALTER TABLE referrals ADD COLUMN decided_at INTEGER;
CREATE INDEX referral_owner ON referrals(referrer_id, state, decided_at);

ALTER TABLE saved_reports ADD COLUMN updated_at INTEGER;
ALTER TABLE privacy_requests ADD COLUMN branch_id TEXT REFERENCES branches(id);
ALTER TABLE privacy_requests ADD COLUMN verified_at INTEGER;
ALTER TABLE privacy_requests ADD COLUMN verified_how TEXT NOT NULL DEFAULT '';
ALTER TABLE privacy_requests ADD COLUMN version INTEGER NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX privacy_one_open ON privacy_requests(client_id, kind) WHERE state IN ('open','verified');
CREATE TABLE legal_holds (
  id TEXT PRIMARY KEY NOT NULL,
  client_id TEXT NOT NULL REFERENCES clients(id),
  reason TEXT NOT NULL CHECK (reason IN ('dispute','payment','authority','safety')),
  note TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  released_at INTEGER,
  released_by TEXT
) STRICT;
CREATE INDEX hold_client ON legal_holds(client_id, released_at);
CREATE TRIGGER anonymize_guard BEFORE UPDATE OF anonymized_at ON clients WHEN NEW.anonymized_at IS NOT NULL AND OLD.anonymized_at IS NULL BEGIN
  SELECT CASE WHEN EXISTS (SELECT 1 FROM legal_holds WHERE client_id = OLD.id AND released_at IS NULL) THEN RAISE(ABORT,'legal_hold') END;
END;
