-- Stock, team and daily operations: additions only. Earlier code ignores every new column and table.
ALTER TABLE products ADD COLUMN barcode TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX product_barcode ON products(barcode) WHERE barcode <> '';
-- The sale a returned item came from, written as kind:id like stock_moves.source.
ALTER TABLE stock_moves ADD COLUMN origin TEXT;
CREATE INDEX move_origin ON stock_moves(origin, lot_id) WHERE origin IS NOT NULL;
-- The first version tried to insert the change itself as a level, so the check on the level refused
-- every movement that left a shelf. The level row now exists first and is then changed.
DROP TRIGGER move_apply;
CREATE TRIGGER move_apply AFTER INSERT ON stock_moves BEGIN
  INSERT INTO stock_levels (branch_id, lot_id, product_id, qty) VALUES (NEW.branch_id, NEW.lot_id, NEW.product_id, 0) ON CONFLICT (branch_id, lot_id) DO NOTHING;
  UPDATE stock_levels SET qty = qty + NEW.qty WHERE branch_id = NEW.branch_id AND lot_id = NEW.lot_id;
END;
CREATE TRIGGER recipe_frozen BEFORE UPDATE ON recipes BEGIN SELECT RAISE(ABORT,'version_immutable'); END;
-- One sheet per service in a visit. It decides whether usage was written down by the practitioner
-- or filled in from the recipe, so a repeated completion never takes stock twice.
CREATE TABLE usage_sheets (
  item_id TEXT PRIMARY KEY NOT NULL REFERENCES visit_items(id),
  visit_id TEXT NOT NULL REFERENCES visits(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  recipe_id TEXT REFERENCES recipes(id),
  state TEXT NOT NULL CHECK (state IN ('auto','recorded')),
  -- [{productId, lotId, qty, reason}] thrown away during the service.
  waste TEXT NOT NULL DEFAULT '[]',
  -- [{productId, qty}] the recipe expected but the shelf did not hold.
  shortages TEXT NOT NULL DEFAULT '[]',
  actor TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE INDEX sheet_visit ON usage_sheets(visit_id);
CREATE INDEX sheet_branch ON usage_sheets(branch_id, at);
ALTER TABLE purchase_orders ADD COLUMN expected_on TEXT;
ALTER TABLE purchase_orders ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE purchase_orders ADD COLUMN approved_at INTEGER;
CREATE INDEX order_branch ON purchase_orders(branch_id, state, created_at);
CREATE INDEX transfer_from ON transfers(from_branch, state);
CREATE INDEX transfer_to ON transfers(to_branch, state);
CREATE INDEX count_branch ON stock_counts(branch_id, state, created_at);
ALTER TABLE equipment_logs ADD COLUMN topic TEXT NOT NULL DEFAULT 'general' CHECK (topic IN ('general','safety','calibration'));
-- The value read from the device during a check, for example a temperature.
ALTER TABLE equipment_logs ADD COLUMN reading TEXT NOT NULL DEFAULT '';
CREATE INDEX equipment_branch ON equipment_logs(branch_id, at);
-- Set as soon as a last working day is agreed. staff.ended_at is written when that day has passed.
ALTER TABLE staff ADD COLUMN last_day TEXT;
CREATE INDEX staff_leaving ON staff(last_day) WHERE last_day IS NOT NULL AND status = 'active';
-- A correcting entry with void = 1 removes the entry it points at from the count.
ALTER TABLE clock_events ADD COLUMN void INTEGER NOT NULL DEFAULT 0 CHECK (void IN (0,1));
CREATE TABLE clock_requests (
  id TEXT PRIMARY KEY NOT NULL,
  staff_id TEXT NOT NULL REFERENCES staff(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  -- Null asks for a missing entry to be added.
  event_id TEXT REFERENCES clock_events(id),
  action TEXT NOT NULL CHECK (action IN ('add','change','remove')),
  kind TEXT NOT NULL CHECK (kind IN ('in','out','break_start','break_end')),
  at INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK (reason <> ''),
  state TEXT NOT NULL DEFAULT 'requested' CHECK (state IN ('requested','approved','declined')),
  requested_by TEXT NOT NULL,
  decided_by TEXT,
  decided_at INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK ((action = 'add') = (event_id IS NULL)),
  CHECK (decided_by IS NULL OR decided_by <> requested_by)
) STRICT;
CREATE UNIQUE INDEX clock_request_open ON clock_requests(event_id) WHERE state = 'requested' AND event_id IS NOT NULL;
CREATE INDEX clock_request_branch ON clock_requests(branch_id, state);
ALTER TABLE leave_requests ADD COLUMN days INTEGER NOT NULL DEFAULT 0;
ALTER TABLE leave_requests ADD COLUMN decided_at INTEGER;
CREATE INDEX leave_staff ON leave_requests(staff_id, date_from);
-- Paid leave days agreed for one person and calendar year.
CREATE TABLE leave_allowances (
  staff_id TEXT NOT NULL REFERENCES staff(id),
  year INTEGER NOT NULL CHECK (year BETWEEN 2020 AND 2100),
  days INTEGER NOT NULL CHECK (days BETWEEN 0 AND 366),
  set_by TEXT NOT NULL,
  PRIMARY KEY (staff_id, year)
) STRICT;
