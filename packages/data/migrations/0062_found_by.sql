-- How a client came to know the salon, if they were asked. 'unsaid' means that they would rather not say, so nobody asks again.
ALTER TABLE clients ADD COLUMN found_by TEXT CHECK (found_by IN ('friend','social','maps','passing','other','unsaid'));
