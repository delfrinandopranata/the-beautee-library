-- After how many days the practitioner asks this client back. Without it the time that the menu gives for the services counts.
ALTER TABLE visits ADD COLUMN return_days INTEGER CHECK (return_days BETWEEN 1 AND 365);
