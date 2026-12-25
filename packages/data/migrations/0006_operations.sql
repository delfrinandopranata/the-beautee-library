CREATE TABLE products (
  id TEXT PRIMARY KEY NOT NULL,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('retail','backbar','sample','supply')),
  -- Quantities are whole base units. One pack holds pack_size base units.
  base_unit TEXT NOT NULL CHECK (base_unit IN ('ml','g','pc')),
  pack_size INTEGER NOT NULL CHECK (pack_size > 0),
  price INTEGER CHECK (price >= 0),
  lot_tracked INTEGER NOT NULL DEFAULT 1 CHECK (lot_tracked IN (0,1)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired')),
  version INTEGER NOT NULL DEFAULT 1,
  CHECK (kind <> 'retail' OR price IS NOT NULL)
) STRICT;
CREATE TABLE reorder_points (
  branch_id TEXT NOT NULL REFERENCES branches(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  qty INTEGER NOT NULL CHECK (qty >= 0),
  PRIMARY KEY (branch_id, product_id)
) STRICT;
CREATE TABLE lots (
  id TEXT PRIMARY KEY NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id),
  code TEXT NOT NULL,
  expires_on TEXT,
  -- Cost of 1,000 base units in rupiah. Null means unknown and is reported as unknown.
  cost_per_1000 INTEGER CHECK (cost_per_1000 >= 0),
  state TEXT NOT NULL DEFAULT 'ok' CHECK (state IN ('ok','quarantine','recalled')),
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (product_id, code)
) STRICT;
CREATE TABLE stock_levels (
  branch_id TEXT NOT NULL REFERENCES branches(id),
  lot_id TEXT NOT NULL REFERENCES lots(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  qty INTEGER NOT NULL,
  PRIMARY KEY (branch_id, lot_id),
  CHECK (qty >= 0)
) STRICT;
CREATE INDEX level_product ON stock_levels(branch_id, product_id);
-- The movement journal is the source of truth. Levels follow through a trigger.
CREATE TABLE stock_moves (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  lot_id TEXT NOT NULL REFERENCES lots(id),
  qty INTEGER NOT NULL CHECK (qty <> 0),
  kind TEXT NOT NULL CHECK (kind IN ('receive','consume','sale','sale_return','waste','count','transfer_out','transfer_in','sample','supplier_return')),
  source TEXT NOT NULL,
  -- Cost of this movement at the time, null when the lot cost is unknown.
  cost INTEGER,
  reason TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (kind, source, lot_id)
) STRICT;
CREATE INDEX move_product ON stock_moves(branch_id, product_id, at);
CREATE TRIGGER move_guard BEFORE INSERT ON stock_moves BEGIN
  SELECT CASE WHEN (SELECT product_id FROM lots WHERE id = NEW.lot_id) <> NEW.product_id THEN RAISE(ABORT,'lot_mismatch') END;
  SELECT CASE WHEN NEW.kind IN ('consume','sale','sample','transfer_out') AND EXISTS (
    SELECT 1 FROM lots WHERE id = NEW.lot_id AND (state <> 'ok' OR (expires_on IS NOT NULL AND expires_on < date('now'))))
  THEN RAISE(ABORT,'lot_unavailable') END;
  SELECT CASE WHEN COALESCE((SELECT qty FROM stock_levels WHERE branch_id = NEW.branch_id AND lot_id = NEW.lot_id),0) + NEW.qty < 0
  THEN RAISE(ABORT,'stock_insufficient') END;
END;
CREATE TRIGGER move_apply AFTER INSERT ON stock_moves BEGIN
  INSERT INTO stock_levels (branch_id, lot_id, product_id, qty) VALUES (NEW.branch_id, NEW.lot_id, NEW.product_id, NEW.qty)
  ON CONFLICT (branch_id, lot_id) DO UPDATE SET qty = qty + NEW.qty;
END;
CREATE TRIGGER move_frozen BEFORE UPDATE ON stock_moves BEGIN SELECT RAISE(ABORT,'move_immutable'); END;
CREATE TABLE recipes (
  id TEXT PRIMARY KEY NOT NULL,
  service_id TEXT NOT NULL REFERENCES services(id),
  number INTEGER NOT NULL,
  -- [{productId, optionId?, stageKind, qty}]
  lines TEXT NOT NULL,
  effective_at INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  UNIQUE (service_id, number)
) STRICT;
CREATE TABLE consumptions (
  id TEXT PRIMARY KEY NOT NULL,
  stage_id TEXT NOT NULL REFERENCES visit_stages(id),
  visit_id TEXT NOT NULL REFERENCES visits(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  service_id TEXT NOT NULL REFERENCES services(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  lot_id TEXT NOT NULL REFERENCES lots(id),
  expected INTEGER NOT NULL DEFAULT 0,
  actual INTEGER NOT NULL CHECK (actual > 0),
  cost INTEGER,
  staff_id TEXT REFERENCES staff(id),
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (stage_id, lot_id)
) STRICT;
CREATE INDEX consumption_visit ON consumptions(visit_id);
CREATE INDEX consumption_time ON consumptions(branch_id, at);
CREATE TABLE suppliers (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  contact TEXT NOT NULL DEFAULT '',
  terms TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired'))
) STRICT;
CREATE TABLE purchase_orders (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  supplier_id TEXT NOT NULL REFERENCES suppliers(id),
  number TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','approved','partial','received','cancelled')),
  -- [{productId, qty, cost}] in base units and total rupiah.
  lines TEXT NOT NULL,
  total INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  approved_by TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (branch_id, number)
) STRICT;
CREATE TABLE receipts (
  id TEXT PRIMARY KEY NOT NULL,
  order_id TEXT NOT NULL REFERENCES purchase_orders(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  -- Supplier delivery note. The same note cannot be received twice.
  reference TEXT NOT NULL,
  invoice_reference TEXT NOT NULL DEFAULT '',
  lines TEXT NOT NULL,
  discrepancy TEXT NOT NULL DEFAULT '',
  total INTEGER NOT NULL,
  received_by TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (order_id, reference)
) STRICT;
CREATE TABLE transfers (
  id TEXT PRIMARY KEY NOT NULL,
  from_branch TEXT NOT NULL REFERENCES branches(id),
  to_branch TEXT NOT NULL REFERENCES branches(id),
  -- [{lotId, productId, sent, received?}]
  lines TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'in_transit' CHECK (state IN ('in_transit','received')),
  sent_by TEXT NOT NULL,
  received_by TEXT,
  sent_at INTEGER NOT NULL DEFAULT (unixepoch()),
  received_at INTEGER,
  note TEXT NOT NULL DEFAULT '',
  CHECK (from_branch <> to_branch)
) STRICT;
CREATE TABLE stock_counts (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  -- [{lotId, expected, counted}]
  lines TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'submitted' CHECK (state IN ('submitted','approved','rejected')),
  reason TEXT NOT NULL DEFAULT '',
  counted_by TEXT NOT NULL,
  decided_by TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  decided_at INTEGER
) STRICT;
CREATE TABLE equipment_logs (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  resource_id TEXT NOT NULL REFERENCES resources(id),
  kind TEXT NOT NULL CHECK (kind IN ('check','service','fault','repair')),
  note TEXT NOT NULL,
  block_id TEXT REFERENCES blocks(id),
  next_due TEXT,
  passed INTEGER CHECK (passed IN (0,1)),
  actor TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX equipment_history ON equipment_logs(resource_id, at);
CREATE TABLE clock_events (
  id TEXT PRIMARY KEY NOT NULL,
  staff_id TEXT NOT NULL REFERENCES staff(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  kind TEXT NOT NULL CHECK (kind IN ('in','out','break_start','break_end')),
  at INTEGER NOT NULL,
  -- A correction points at the entry it replaces. The original row is never changed.
  corrects TEXT UNIQUE REFERENCES clock_events(id),
  reason TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK (corrects IS NULL OR reason <> '')
) STRICT;
CREATE INDEX clock_staff ON clock_events(staff_id, at);
CREATE TRIGGER clock_frozen BEFORE UPDATE ON clock_events BEGIN SELECT RAISE(ABORT,'clock_immutable'); END;
CREATE TABLE timesheets (
  id TEXT PRIMARY KEY NOT NULL,
  staff_id TEXT NOT NULL REFERENCES staff(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  date_from TEXT NOT NULL,
  date_to TEXT NOT NULL,
  worked_minutes INTEGER NOT NULL,
  break_minutes INTEGER NOT NULL,
  overtime_minutes INTEGER NOT NULL,
  overtime_approved INTEGER NOT NULL DEFAULT 0 CHECK (overtime_approved IN (0,1)),
  approved_by TEXT NOT NULL,
  approved_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (staff_id, branch_id, date_from)
) STRICT;
CREATE TABLE leave_requests (
  id TEXT PRIMARY KEY NOT NULL,
  staff_id TEXT NOT NULL REFERENCES staff(id),
  branch_id TEXT NOT NULL REFERENCES branches(id),
  date_from TEXT NOT NULL,
  date_to TEXT NOT NULL,
  -- Broad type only. No health detail is collected.
  kind TEXT NOT NULL CHECK (kind IN ('annual','sick','unpaid','other')),
  state TEXT NOT NULL DEFAULT 'requested' CHECK (state IN ('requested','approved','declined','cancelled')),
  block_id TEXT REFERENCES blocks(id),
  decided_by TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK (date_from <= date_to)
) STRICT;
CREATE INDEX leave_branch ON leave_requests(branch_id, state);
CREATE TABLE expenses (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  date TEXT NOT NULL,
  account TEXT NOT NULL REFERENCES accounts(code),
  supplier TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  paid_from TEXT NOT NULL CHECK (paid_from IN ('1010','2000')),
  -- Stock receipts are already capitalised and may not be entered again.
  invoice_reference TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'submitted' CHECK (state IN ('submitted','approved','rejected')),
  created_by TEXT NOT NULL,
  decided_by TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE INDEX expense_date ON expenses(branch_id, date);
CREATE TABLE day_logs (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('opening','closing')),
  checks TEXT NOT NULL,
  exceptions TEXT NOT NULL DEFAULT '[]',
  handover TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL,
  acknowledged_by TEXT,
  acknowledged_at INTEGER,
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (branch_id, date, kind)
) STRICT;
