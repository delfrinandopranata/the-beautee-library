-- Why an expense was rejected, for the person who sent it.
ALTER TABLE expenses ADD COLUMN reason TEXT NOT NULL DEFAULT '';

-- The overview asks for both of these all day long. Only what still waits is in the index.
CREATE INDEX expense_waits ON expenses(branch_id, created_at) WHERE state = 'submitted';
CREATE INDEX settlement_exception ON settlement_lines(settlement_id) WHERE state = 'exception';
