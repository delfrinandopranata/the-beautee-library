CREATE TABLE roster_rules (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL,
  staff_id TEXT NOT NULL REFERENCES staff(id),
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  kind TEXT NOT NULL CHECK (kind IN ('work','break','training')),
  starts INTEGER NOT NULL CHECK (starts BETWEEN 0 AND 1439),
  ends INTEGER NOT NULL CHECK (ends BETWEEN 1 AND 1440),
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  FOREIGN KEY (branch_id, staff_id) REFERENCES assignments(branch_id, resource_id),
  CHECK (starts < ends)
) STRICT;
CREATE INDEX roster_staff ON roster_rules(staff_id, weekday);
CREATE INDEX roster_branch ON roster_rules(branch_id, weekday);
-- An exception row replaces the recurring rules of that person, outlet and date.
CREATE TABLE roster_exceptions (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL,
  staff_id TEXT NOT NULL REFERENCES staff(id),
  date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('work','break','training','off')),
  starts INTEGER NOT NULL DEFAULT 0,
  ends INTEGER NOT NULL DEFAULT 1440,
  note TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (branch_id, staff_id) REFERENCES assignments(branch_id, resource_id),
  CHECK (starts < ends)
) STRICT;
CREATE INDEX exception_date ON roster_exceptions(branch_id, date);
-- Downtime for a person or unit. Existing visits stay visible and are flagged for a decision.
CREATE TABLE blocks (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  resource_id TEXT NOT NULL REFERENCES resources(id),
  kind TEXT NOT NULL CHECK (kind IN ('maintenance','leave','manual')),
  starts INTEGER NOT NULL,
  ends INTEGER NOT NULL,
  reason TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  released_at INTEGER,
  CHECK (starts < ends)
) STRICT;
CREATE INDEX block_time ON blocks(resource_id, ends);
CREATE TABLE clients (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT UNIQUE REFERENCES users(id),
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  locale TEXT NOT NULL DEFAULT 'id' CHECK (locale IN ('id','en')),
  -- Channel for booking messages. Marketing is governed by consents only.
  contact TEXT NOT NULL DEFAULT 'whatsapp' CHECK (contact IN ('whatsapp','phone','email','inbox','none')),
  source TEXT NOT NULL DEFAULT 'online',
  merged_into TEXT REFERENCES clients(id),
  anonymized_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX client_phone ON clients(phone);
CREATE INDEX client_name ON clients(name COLLATE NOCASE);
CREATE TABLE parties (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  name TEXT NOT NULL,
  payer_client_id TEXT REFERENCES clients(id),
  -- Whether the group may go ahead when some members cannot be placed.
  allow_partial INTEGER NOT NULL DEFAULT 0 CHECK (allow_partial IN (0,1)),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE TABLE series (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  client_id TEXT NOT NULL REFERENCES clients(id),
  every_days INTEGER NOT NULL CHECK (every_days BETWEEN 1 AND 365),
  occurrences INTEGER NOT NULL CHECK (occurrences BETWEEN 2 AND 26),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE TABLE visits (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  -- Short code read out at the desk. It identifies a visit but grants no access.
  code TEXT NOT NULL,
  client_id TEXT REFERENCES clients(id),
  party_id TEXT REFERENCES parties(id),
  series_id TEXT REFERENCES series(id),
  series_index INTEGER,
  source TEXT NOT NULL CHECK (source IN ('online','reception','walk_in','waitlist','corrective')),
  channel TEXT NOT NULL DEFAULT 'direct',
  corrective_of TEXT REFERENCES visits(id),
  state TEXT NOT NULL CHECK (state IN ('held','confirmed','arrived','in_service','completed','cancelled','expired','no_show')),
  starts INTEGER NOT NULL,
  ends INTEGER NOT NULL,
  hold_expires INTEGER NOT NULL,
  holder TEXT NOT NULL,
  quote_total INTEGER NOT NULL CHECK (quote_total >= 0),
  -- 'estimate' covers ranges and consultations. Only 'agreed' amounts reach an invoice.
  price_state TEXT NOT NULL CHECK (price_state IN ('agreed','estimate')),
  quote_max INTEGER NOT NULL,
  policy_id TEXT REFERENCES policies(id),
  deposit_required INTEGER NOT NULL DEFAULT 0 CHECK (deposit_required >= 0),
  locale TEXT NOT NULL DEFAULT 'id',
  request_note TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  confirmed_at INTEGER,
  arrived_at INTEGER,
  started_at INTEGER,
  completed_at INTEGER,
  closed_at INTEGER,
  close_reason TEXT,
  UNIQUE (branch_id, code),
  UNIQUE (branch_id, id),
  CHECK (starts < ends),
  CHECK (corrective_of IS NULL OR source = 'corrective')
) STRICT;
CREATE INDEX visit_day ON visits(branch_id, starts);
CREATE INDEX visit_client ON visits(client_id, starts);
CREATE INDEX visit_state ON visits(state, hold_expires);
CREATE INDEX visit_party ON visits(party_id);
CREATE INDEX visit_series ON visits(series_id, series_index);
CREATE INDEX visit_holder ON visits(holder, state);
CREATE TABLE visit_items (
  id TEXT PRIMARY KEY NOT NULL,
  visit_id TEXT NOT NULL,
  branch_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  service_id TEXT NOT NULL REFERENCES services(id),
  service_version_id TEXT NOT NULL REFERENCES service_versions(id),
  options TEXT NOT NULL DEFAULT '[]',
  staff_id TEXT REFERENCES staff(id),
  preferred_staff_id TEXT REFERENCES staff(id),
  starts INTEGER NOT NULL,
  ends INTEGER NOT NULL,
  price INTEGER NOT NULL CHECK (price >= 0),
  price_max INTEGER NOT NULL,
  price_type TEXT NOT NULL,
  title_id TEXT NOT NULL,
  title_en TEXT NOT NULL,
  FOREIGN KEY (branch_id, visit_id) REFERENCES visits(branch_id, id),
  FOREIGN KEY (service_id, service_version_id) REFERENCES service_versions(service_id, id)
) STRICT;
CREATE INDEX item_visit ON visit_items(visit_id, seq);
CREATE INDEX item_staff ON visit_items(staff_id, starts);
CREATE INDEX item_service ON visit_items(service_id, starts);
CREATE TABLE claims (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL,
  visit_id TEXT NOT NULL,
  item_id TEXT NOT NULL REFERENCES visit_items(id),
  stage INTEGER NOT NULL DEFAULT 0,
  resource_id TEXT NOT NULL,
  starts INTEGER NOT NULL,
  ends INTEGER NOT NULL,
  FOREIGN KEY (branch_id, visit_id) REFERENCES visits(branch_id, id),
  FOREIGN KEY (branch_id, resource_id) REFERENCES assignments(branch_id, resource_id),
  CHECK (starts < ends)
) STRICT;
CREATE INDEX claim_overlap ON claims(resource_id, ends, starts);
CREATE INDEX claim_visit ON claims(visit_id);
CREATE INDEX claim_branch ON claims(branch_id, starts);
CREATE TRIGGER claim_guard BEFORE INSERT ON claims BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM visits WHERE id = NEW.visit_id AND branch_id = NEW.branch_id
    AND (state IN ('confirmed','arrived','in_service') OR (state = 'held' AND hold_expires > unixepoch()))
  ) THEN RAISE(ABORT,'inactive_visit') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM claims c JOIN visits v ON v.id = c.visit_id
    WHERE c.resource_id = NEW.resource_id
      -- Travel time separates work in different outlets.
      AND c.ends > NEW.starts - CASE WHEN c.branch_id <> NEW.branch_id THEN (SELECT travel_minutes * 60 FROM org) ELSE 0 END
      AND c.starts < NEW.ends + CASE WHEN c.branch_id <> NEW.branch_id THEN (SELECT travel_minutes * 60 FROM org) ELSE 0 END
      AND (v.state IN ('confirmed','arrived','in_service') OR (v.state = 'held' AND v.hold_expires > unixepoch()))
  ) THEN RAISE(ABORT,'resource_conflict') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM blocks b WHERE b.resource_id = NEW.resource_id AND b.released_at IS NULL
    AND b.starts < NEW.ends AND NEW.starts < b.ends
  ) THEN RAISE(ABORT,'resource_blocked') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM resources r JOIN assignments a ON a.resource_id = r.id AND a.branch_id = NEW.branch_id
    WHERE r.id = NEW.resource_id AND (r.condition IN ('fault','retired') OR a.active = 0)
  ) THEN RAISE(ABORT,'resource_blocked') END;
END;
CREATE TRIGGER claim_update BEFORE UPDATE ON claims BEGIN
  SELECT RAISE(ABORT,'replace_claims_in_atomic_batch');
END;
CREATE TRIGGER visit_guard BEFORE UPDATE OF state ON visits WHEN NEW.state <> OLD.state BEGIN
  SELECT CASE WHEN NOT (
    (OLD.state = 'held' AND NEW.state IN ('cancelled','expired'))
    OR (OLD.state = 'held' AND NEW.state = 'confirmed' AND OLD.hold_expires > unixepoch()
        AND EXISTS (SELECT 1 FROM claims WHERE visit_id = OLD.id))
    OR (OLD.state = 'confirmed' AND NEW.state IN ('arrived','cancelled','no_show'))
    OR (OLD.state = 'arrived' AND NEW.state IN ('in_service','cancelled'))
    OR (OLD.state = 'in_service' AND NEW.state = 'completed')
  ) THEN RAISE(ABORT,'invalid_transition') END;
END;
CREATE TRIGGER hold_locked BEFORE UPDATE OF hold_expires ON visits WHEN NEW.hold_expires <> OLD.hold_expires BEGIN
  SELECT RAISE(ABORT,'new_hold_required');
END;
CREATE TABLE visit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  visit_id TEXT NOT NULL REFERENCES visits(id),
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  actor TEXT NOT NULL,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '{}'
) STRICT;
CREATE INDEX visit_history ON visit_events(visit_id, id);
-- Opaque capability links. Only a hash is stored.
CREATE TABLE guest_links (
  id TEXT PRIMARY KEY NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  purpose TEXT NOT NULL CHECK (purpose IN ('manage','claim','offer','party')),
  visit_id TEXT REFERENCES visits(id),
  party_id TEXT REFERENCES parties(id),
  target_id TEXT,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX link_visit ON guest_links(visit_id, purpose);
CREATE TABLE waitlist (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  client_id TEXT NOT NULL REFERENCES clients(id),
  selections TEXT NOT NULL,
  preferred_staff_id TEXT REFERENCES staff(id),
  date_from TEXT NOT NULL,
  date_to TEXT NOT NULL,
  minute_from INTEGER NOT NULL DEFAULT 0,
  minute_to INTEGER NOT NULL DEFAULT 1440,
  weekdays TEXT NOT NULL DEFAULT '[0,1,2,3,4,5,6]',
  contact_ok INTEGER NOT NULL CHECK (contact_ok IN (0,1)),
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','offered','claimed','closed')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE INDEX waitlist_order ON waitlist(branch_id, state, created_at, id);
CREATE TABLE waitlist_offers (
  id TEXT PRIMARY KEY NOT NULL,
  waitlist_id TEXT NOT NULL REFERENCES waitlist(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  starts INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','claimed','declined','expired')),
  visit_id TEXT REFERENCES visits(id),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  decided_at INTEGER
) STRICT;
CREATE UNIQUE INDEX offer_open ON waitlist_offers(waitlist_id) WHERE state = 'open';
CREATE INDEX offer_slot ON waitlist_offers(branch_id, starts, state);
CREATE TABLE queue_tickets (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  date TEXT NOT NULL,
  number INTEGER NOT NULL,
  visit_id TEXT REFERENCES visits(id),
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  selections TEXT NOT NULL DEFAULT '[]',
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting','called','served','left')),
  estimate_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (branch_id, date, number)
) STRICT;
-- Extra work or a price change proposed during a visit. The approval is bound to one visit version.
CREATE TABLE visit_changes (
  id TEXT PRIMARY KEY NOT NULL,
  visit_id TEXT NOT NULL REFERENCES visits(id),
  item_id TEXT REFERENCES visit_items(id),
  kind TEXT NOT NULL CHECK (kind IN ('extra','price')),
  visit_version INTEGER NOT NULL,
  title_id TEXT NOT NULL,
  title_en TEXT NOT NULL,
  price_delta INTEGER NOT NULL,
  minutes_delta INTEGER NOT NULL DEFAULT 0 CHECK (minutes_delta >= 0),
  selection TEXT NOT NULL DEFAULT '{}',
  state TEXT NOT NULL DEFAULT 'proposed' CHECK (state IN ('proposed','accepted','declined','superseded')),
  proposed_by TEXT NOT NULL,
  decided_by TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  decided_at INTEGER
) STRICT;
CREATE INDEX change_visit ON visit_changes(visit_id, state);
-- Future visits that need a person to decide: expired skill, leave, closure, ended staff, downtime, overrun.
CREATE TABLE interventions (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  visit_id TEXT NOT NULL REFERENCES visits(id),
  resource_id TEXT REFERENCES resources(id),
  reason TEXT NOT NULL CHECK (reason IN ('closure','leave','skill','staff_ended','maintenance','overrun','roster')),
  source TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','resolved')),
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  resolved_at INTEGER,
  resolved_by TEXT,
  UNIQUE (visit_id, reason, source)
) STRICT;
CREATE INDEX intervention_open ON interventions(branch_id, state);
CREATE TABLE counters (
  branch_id TEXT NOT NULL REFERENCES branches(id),
  name TEXT NOT NULL,
  value INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (branch_id, name)
) STRICT;
