-- Marks the log entry that put a unit back in use, so a later repair only answers the faults reported since.
ALTER TABLE equipment_logs ADD COLUMN back_in_use INTEGER NOT NULL DEFAULT 0 CHECK (back_in_use IN (0, 1));
