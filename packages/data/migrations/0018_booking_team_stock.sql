-- Limits in booking, team and stock. Additive: earlier code leaves both columns empty and keeps its behaviour.

-- The outlet's own date of a movement. Expiry was compared with the UTC date, so a lot that expired
-- yesterday could still leave the shelf until the morning in Asia. Code before this column writes none.
ALTER TABLE stock_moves ADD COLUMN on_date TEXT;
DROP TRIGGER move_guard;
CREATE TRIGGER move_guard BEFORE INSERT ON stock_moves BEGIN
  SELECT CASE WHEN (SELECT product_id FROM lots WHERE id = NEW.lot_id) <> NEW.product_id THEN RAISE(ABORT,'lot_mismatch') END;
  SELECT CASE WHEN NEW.kind IN ('consume','sale','sample','transfer_out') AND EXISTS (
    SELECT 1 FROM lots WHERE id = NEW.lot_id AND (state <> 'ok' OR (expires_on IS NOT NULL AND expires_on < COALESCE(NEW.on_date, date('now')))))
  THEN RAISE(ABORT,'lot_unavailable') END;
  SELECT CASE WHEN COALESCE((SELECT qty FROM stock_levels WHERE branch_id = NEW.branch_id AND lot_id = NEW.lot_id),0) + NEW.qty < 0
  THEN RAISE(ABORT,'stock_insufficient') END;
END;

-- Leave days that fall in the calendar year after the one the leave starts in. `days` stays the total.
ALTER TABLE leave_requests ADD COLUMN days_next INTEGER NOT NULL DEFAULT 0 CHECK (days_next >= 0);
-- Which days of older leave were working days is not stored, so they are shared out by calendar days.
UPDATE leave_requests SET days_next = MIN(days, CAST(ROUND(
    days * (julianday(date_to) - julianday(substr(date_to, 1, 4) || '-01-01') + 1) / (julianday(date_to) - julianday(date_from) + 1)) AS INTEGER))
  WHERE substr(date_from, 1, 4) < substr(date_to, 1, 4);
