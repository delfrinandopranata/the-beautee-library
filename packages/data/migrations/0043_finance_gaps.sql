-- A client who says the deposit was transferred. It is a message for finance and never money: nothing sums the kind 'pending'.
ALTER TABLE deposit_events ADD COLUMN closed_at INTEGER;
CREATE UNIQUE INDEX deposit_claim_open ON deposit_events(visit_id) WHERE kind = 'pending' AND closed_at IS NULL;
