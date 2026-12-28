-- The salon's answer to a review. It is shown wherever the review itself is shown.
ALTER TABLE reviews ADD COLUMN reply TEXT NOT NULL DEFAULT '';
ALTER TABLE reviews ADD COLUMN replied_at INTEGER;
ALTER TABLE reviews ADD COLUMN replied_by TEXT;
-- Who settled a complaint, so its outcome keeps its author when the complaint is opened again.
ALTER TABLE cases ADD COLUMN resolved_by TEXT;
