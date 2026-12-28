-- Credit with an end date, for the message to its client before it ends.
CREATE INDEX credit_ends ON credit_accounts(expires_at) WHERE state = 'active' AND expires_at IS NOT NULL;
