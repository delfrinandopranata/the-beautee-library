-- A client who says the deposit was transferred. It is a message for finance and never money: nothing sums the kind 'pending'.
ALTER TABLE deposit_events ADD COLUMN closed_at INTEGER;
CREATE UNIQUE INDEX deposit_claim_open ON deposit_events(visit_id) WHERE kind = 'pending' AND closed_at IS NULL;

-- Points are corrected with a new row, never by changing or removing one.
CREATE TRIGGER points_keep BEFORE DELETE ON points BEGIN SELECT RAISE(ABORT,'points_immutable'); END;

-- A finished look at who can sign in: every staff account as it was, with the decision taken.
CREATE TABLE access_reviews (
  id TEXT PRIMARY KEY NOT NULL,
  reviewed_by TEXT NOT NULL REFERENCES users(id),
  at INTEGER NOT NULL,
  -- [{id, grants: [{role, branchId}], decision: 'keep' | 'change' | 'end'}]. Names are looked up when shown.
  accounts TEXT NOT NULL CHECK (json_valid(accounts)),
  note TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX access_review_at ON access_reviews(at);
CREATE TRIGGER access_review_frozen BEFORE UPDATE ON access_reviews BEGIN SELECT RAISE(ABORT,'version_immutable'); END;
CREATE TRIGGER access_review_keep BEFORE DELETE ON access_reviews BEGIN SELECT RAISE(ABORT,'version_immutable'); END;
