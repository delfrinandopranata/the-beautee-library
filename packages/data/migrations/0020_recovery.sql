-- A replaced session token keeps working until the browser has shown the new one, then for a short while
-- longer, so parallel requests and a lost answer do not sign anybody out.
ALTER TABLE sessions ADD COLUMN prev_hash TEXT;
ALTER TABLE sessions ADD COLUMN prev_until INTEGER;
CREATE INDEX session_prev ON sessions(prev_hash) WHERE prev_hash IS NOT NULL;
-- A link that replaces a lost authenticator. It asks for the password, where a reset link asks for the second factor.
ALTER TABLE invites ADD COLUMN factor INTEGER NOT NULL DEFAULT 0 CHECK (factor IN (0,1));
