-- Illustrative D1-compatible scheduling tables. All timestamps are Unix seconds.
PRAGMA foreign_keys=ON;
CREATE TABLE branches (
  id TEXT PRIMARY KEY NOT NULL,
  time_zone TEXT NOT NULL
);
CREATE TABLE resources (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('person','chair','basin','room','tool'))
);
CREATE TABLE assignments (
  branch TEXT NOT NULL REFERENCES branches(id),
  resource TEXT NOT NULL REFERENCES resources(id),
  PRIMARY KEY(branch,resource)
);
CREATE TABLE visits (
  id TEXT PRIMARY KEY NOT NULL,
  branch TEXT NOT NULL REFERENCES branches(id),
  actor TEXT NOT NULL,
  request_key TEXT NOT NULL,
  digest TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('held','confirmed','cancelled','expired')),
  expires INTEGER NOT NULL,
  price_idr INTEGER NOT NULL CHECK (typeof(price_idr)='integer' AND price_idr>=0),
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE(branch,actor,request_key),
  UNIQUE(branch,id)
);
-- One row per continuous occupied interval. Use the same global person ID in all branches.
CREATE TABLE claims (
  id TEXT PRIMARY KEY NOT NULL,
  branch TEXT NOT NULL,
  visit TEXT NOT NULL,
  resource TEXT NOT NULL,
  starts INTEGER NOT NULL,
  ends INTEGER NOT NULL,
  FOREIGN KEY (branch,visit) REFERENCES visits(branch,id),
  FOREIGN KEY (branch,resource) REFERENCES assignments(branch,resource),
  CHECK (typeof(starts)='integer' AND typeof(ends)='integer' AND starts<ends)
);
CREATE INDEX claim_overlap ON claims(resource,starts,ends);
CREATE INDEX claim_visit ON claims(visit);
CREATE INDEX expire_held ON visits(state,expires);
CREATE TRIGGER claim_guard BEFORE INSERT ON claims BEGIN
  SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM visits WHERE id=NEW.visit AND branch=NEW.branch AND
    (state='confirmed' OR (state='held' AND expires>unixepoch()))
  ) THEN RAISE(ABORT,'inactive_visit') END;
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM claims c JOIN visits v ON v.id=c.visit
    WHERE c.resource=NEW.resource AND c.starts<NEW.ends AND NEW.starts<c.ends
    AND (v.state='confirmed' OR (v.state='held' AND v.expires>unixepoch()))
  ) THEN RAISE(ABORT,'resource_conflict') END;
END;
CREATE TRIGGER guard_claim_update BEFORE UPDATE ON claims BEGIN
  SELECT RAISE(ABORT,'replace_claims_in_atomic_batch');
END;
CREATE TRIGGER visit_guard BEFORE UPDATE OF state ON visits
WHEN NEW.state<>OLD.state BEGIN
  SELECT CASE WHEN NOT (
    (OLD.state='held' AND NEW.state IN ('cancelled','expired'))
    OR (OLD.state='held' AND NEW.state='confirmed' AND OLD.expires>unixepoch()
       AND EXISTS (SELECT 1 FROM claims WHERE visit=OLD.id))
    OR (OLD.state='confirmed' AND NEW.state='cancelled')
  ) THEN RAISE(ABORT,'invalid_transition') END;
END;
CREATE TRIGGER lock_expiry BEFORE UPDATE OF expires ON visits BEGIN
  SELECT RAISE(ABORT,'new_hold_required');
END;
CREATE TABLE delivery_events (
  event_id TEXT PRIMARY KEY NOT NULL,
  visit TEXT NOT NULL REFERENCES visits(id),
  kind TEXT NOT NULL,
  version INTEGER NOT NULL,
  UNIQUE(visit,kind,version)
);
