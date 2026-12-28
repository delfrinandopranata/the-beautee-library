-- When an approved order went to its supplier. Orders from before this was kept count as sent.
ALTER TABLE purchase_orders ADD COLUMN sent_at INTEGER;
UPDATE purchase_orders SET sent_at = COALESCE(approved_at, created_at) WHERE state IN ('approved','partial','received');
