-- Alerts for a device while the app is closed. A device belongs to one sign-in, and ends with it.
CREATE TABLE push_devices (
  id TEXT PRIMARY KEY NOT NULL,
  session_id TEXT NOT NULL UNIQUE REFERENCES sessions(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  told_at INTEGER NOT NULL,
  failures INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE TRIGGER push_device_signed_out AFTER UPDATE OF revoked_at ON sessions WHEN NEW.revoked_at IS NOT NULL BEGIN
  DELETE FROM push_devices WHERE session_id = NEW.id;
END;
-- The one key pair this installation signs its alerts with. The private half and the signed passes are encrypted.
CREATE TABLE push_key (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  public_key TEXT NOT NULL,
  private_key TEXT NOT NULL,
  origin TEXT NOT NULL,
  passes TEXT NOT NULL DEFAULT ''
) STRICT;
