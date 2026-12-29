-- Why a client cancelled, if they chose to say. None of the answers is about health.
ALTER TABLE visits ADD COLUMN cancel_why TEXT CHECK (cancel_why IN ('time','price','elsewhere','personal'));
