-- When a client who is running late says they will be there. It belongs to the time of the visit, so another time clears it.
ALTER TABLE visits ADD COLUMN expected_at INTEGER;
CREATE TRIGGER visit_moved_arrival AFTER UPDATE OF starts ON visits WHEN NEW.starts <> OLD.starts AND NEW.expected_at IS NOT NULL BEGIN
  UPDATE visits SET expected_at = NULL WHERE id = NEW.id;
END;
