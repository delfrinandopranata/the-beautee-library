-- What the practitioner tells this client about looking after the result. The client reads it with the advice for the service.
ALTER TABLE visits ADD COLUMN home_note TEXT NOT NULL DEFAULT '';
