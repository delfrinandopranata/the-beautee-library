-- A transfer the sending outlet took back before it arrived. It is closed like a received one, and its goods are on the shelf they left.
ALTER TABLE transfers ADD COLUMN returned INTEGER NOT NULL DEFAULT 0 CHECK (returned IN (0, 1));
