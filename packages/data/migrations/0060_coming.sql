-- When a client said that they are coming. It belongs to the time of the visit, so another time clears it.
ALTER TABLE visits ADD COLUMN coming_at INTEGER;
CREATE TRIGGER visit_moved_answer AFTER UPDATE OF starts ON visits WHEN NEW.starts <> OLD.starts AND NEW.coming_at IS NOT NULL BEGIN
  UPDATE visits SET coming_at = NULL WHERE id = NEW.id;
END;
