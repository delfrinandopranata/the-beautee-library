CREATE TABLE drawers (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  business_date TEXT NOT NULL,
  opening INTEGER NOT NULL CHECK (opening >= 0),
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','counted','closed')),
  expected INTEGER,
  counted INTEGER CHECK (counted >= 0),
  variance INTEGER,
  note TEXT NOT NULL DEFAULT '',
  opened_by TEXT NOT NULL,
  opened_at INTEGER NOT NULL DEFAULT (unixepoch()),
  counted_by TEXT,
  counted_at INTEGER,
  closed_by TEXT,
  closed_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE UNIQUE INDEX drawer_open ON drawers(branch_id) WHERE state <> 'closed';
CREATE TABLE cash_moves (
  id TEXT PRIMARY KEY NOT NULL,
  drawer_id TEXT NOT NULL REFERENCES drawers(id),
  kind TEXT NOT NULL CHECK (kind IN ('in','out')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL,
  account TEXT NOT NULL,
  actor TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX cash_drawer ON cash_moves(drawer_id);
CREATE TABLE promotions (
  id TEXT PRIMARY KEY NOT NULL,
  code TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name_id TEXT NOT NULL,
  name_en TEXT NOT NULL,
  branch_id TEXT REFERENCES branches(id),
  type TEXT NOT NULL CHECK (type IN ('fixed','percent')),
  value INTEGER NOT NULL CHECK (value > 0),
  cap INTEGER CHECK (cap > 0),
  min_spend INTEGER NOT NULL DEFAULT 0,
  priority INTEGER NOT NULL DEFAULT 100,
  stackable INTEGER NOT NULL DEFAULT 0 CHECK (stackable IN (0,1)),
  service_ids TEXT,
  weekdays TEXT,
  minute_from INTEGER,
  minute_to INTEGER,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  max_uses INTEGER CHECK (max_uses > 0),
  per_client INTEGER CHECK (per_client > 0),
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','active','ended')),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  CHECK (starts_at < ends_at),
  CHECK (type <> 'percent' OR value <= 10000)
) STRICT;
CREATE TABLE invoices (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  number TEXT,
  visit_id TEXT REFERENCES visits(id),
  party_id TEXT REFERENCES parties(id),
  client_id TEXT REFERENCES clients(id),
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','issued','partially_paid','settled','void')),
  business_date TEXT NOT NULL,
  subtotal INTEGER NOT NULL DEFAULT 0,
  discount INTEGER NOT NULL DEFAULT 0,
  tax INTEGER NOT NULL DEFAULT 0,
  earned INTEGER NOT NULL DEFAULT 0,
  tip INTEGER NOT NULL DEFAULT 0 CHECK (tip >= 0),
  -- Sale total including tax and tip.
  total INTEGER NOT NULL DEFAULT 0 CHECK (total >= 0),
  tax_bps INTEGER NOT NULL DEFAULT 0,
  tax_inclusive INTEGER NOT NULL DEFAULT 1,
  -- Frozen receipt content, written once at issue.
  snapshot TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  issued_at INTEGER,
  settled_at INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  UNIQUE (branch_id, number)
) STRICT;
CREATE UNIQUE INDEX invoice_visit ON invoices(visit_id) WHERE visit_id IS NOT NULL AND state <> 'void';
CREATE INDEX invoice_date ON invoices(branch_id, business_date, state);
CREATE INDEX invoice_client ON invoices(client_id);
CREATE TRIGGER invoice_frozen BEFORE UPDATE OF number, subtotal, discount, tax, earned, tip, total, tax_bps, tax_inclusive, snapshot ON invoices
WHEN OLD.state <> 'draft' BEGIN SELECT RAISE(ABORT,'invoice_immutable'); END;
CREATE TABLE invoice_lines (
  id TEXT PRIMARY KEY NOT NULL,
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  seq INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('service','product','package','membership','gift')),
  ref_id TEXT NOT NULL,
  visit_item_id TEXT REFERENCES visit_items(id),
  title_id TEXT NOT NULL,
  title_en TEXT NOT NULL,
  qty INTEGER NOT NULL DEFAULT 1 CHECK (qty > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  amount INTEGER NOT NULL,
  discount INTEGER NOT NULL DEFAULT 0,
  tax INTEGER NOT NULL DEFAULT 0,
  earned INTEGER NOT NULL DEFAULT 0,
  -- [{staffId, weight}] agreed when the work was delivered.
  staff TEXT NOT NULL DEFAULT '[]',
  package_use_id TEXT
) STRICT;
CREATE INDEX line_invoice ON invoice_lines(invoice_id, seq);
CREATE TABLE promo_uses (
  id TEXT PRIMARY KEY NOT NULL,
  promotion_id TEXT NOT NULL REFERENCES promotions(id),
  invoice_id TEXT NOT NULL REFERENCES invoices(id),
  client_id TEXT REFERENCES clients(id),
  amount INTEGER NOT NULL,
  released_at INTEGER,
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (promotion_id, invoice_id)
) STRICT;
CREATE TRIGGER promo_cap BEFORE INSERT ON promo_uses BEGIN
  SELECT CASE WHEN (SELECT max_uses FROM promotions WHERE id = NEW.promotion_id) <=
    (SELECT COUNT(*) FROM promo_uses WHERE promotion_id = NEW.promotion_id AND released_at IS NULL)
  THEN RAISE(ABORT,'promo_exhausted') END;
  SELECT CASE WHEN NEW.client_id IS NOT NULL AND (SELECT per_client FROM promotions WHERE id = NEW.promotion_id) <=
    (SELECT COUNT(*) FROM promo_uses WHERE promotion_id = NEW.promotion_id AND client_id = NEW.client_id AND released_at IS NULL)
  THEN RAISE(ABORT,'promo_exhausted') END;
END;
CREATE TABLE tenders (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  purpose TEXT NOT NULL CHECK (purpose IN ('sale','deposit')),
  invoice_id TEXT REFERENCES invoices(id),
  visit_id TEXT REFERENCES visits(id),
  method TEXT NOT NULL CHECK (method IN ('cash','qris','card','credit')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  -- 'unmatched' is verified money that arrived without a live reservation.
  state TEXT NOT NULL CHECK (state IN ('pending','verified','failed','disputed','unmatched')),
  reference TEXT,
  merchant TEXT NOT NULL DEFAULT '',
  cash_given INTEGER,
  change_given INTEGER,
  drawer_id TEXT REFERENCES drawers(id),
  credit_account_id TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  verified_by TEXT,
  verified_at INTEGER,
  note TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  CHECK ((purpose = 'sale') = (invoice_id IS NOT NULL)),
  CHECK (method NOT IN ('qris','card') OR state IN ('pending','failed') OR reference IS NOT NULL)
) STRICT;
CREATE UNIQUE INDEX tender_reference ON tenders(method, merchant, reference) WHERE reference IS NOT NULL AND state <> 'failed';
CREATE INDEX tender_invoice ON tenders(invoice_id);
CREATE INDEX tender_visit ON tenders(visit_id);
CREATE INDEX tender_state ON tenders(branch_id, state);
CREATE INDEX tender_drawer ON tenders(drawer_id);
CREATE TABLE deposit_events (
  id TEXT PRIMARY KEY NOT NULL,
  visit_id TEXT NOT NULL REFERENCES visits(id),
  tender_id TEXT REFERENCES tenders(id),
  kind TEXT NOT NULL CHECK (kind IN ('requested','pending','verified','applied','released','refunded','disputed','withheld')),
  amount INTEGER NOT NULL CHECK (amount >= 0),
  invoice_id TEXT REFERENCES invoices(id),
  actor TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX deposit_visit ON deposit_events(visit_id, at);
CREATE UNIQUE INDEX deposit_once ON deposit_events(tender_id, kind) WHERE kind IN ('verified','applied');
CREATE TABLE refunds (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  tender_id TEXT NOT NULL REFERENCES tenders(id),
  invoice_id TEXT REFERENCES invoices(id),
  number TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  -- Parts of the credited amount.
  earned INTEGER NOT NULL DEFAULT 0,
  tax INTEGER NOT NULL DEFAULT 0,
  tip INTEGER NOT NULL DEFAULT 0,
  -- [{lineId, amount}] net amounts credited per sale line.
  lines TEXT NOT NULL DEFAULT '[]',
  reason TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('pending','succeeded','failed')),
  reference TEXT,
  drawer_id TEXT REFERENCES drawers(id),
  business_date TEXT NOT NULL,
  approved_by TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  settled_at INTEGER,
  UNIQUE (branch_id, number)
) STRICT;
CREATE INDEX refund_tender ON refunds(tender_id);
CREATE INDEX refund_invoice ON refunds(invoice_id);
CREATE INDEX refund_date ON refunds(branch_id, business_date);
-- Pending refunds count against the collected amount, so parallel requests cannot exceed it.
CREATE TRIGGER refund_cap BEFORE INSERT ON refunds BEGIN
  SELECT CASE WHEN NEW.amount + (SELECT COALESCE(SUM(amount),0) FROM refunds WHERE tender_id = NEW.tender_id AND state <> 'failed')
    > (SELECT amount FROM tenders WHERE id = NEW.tender_id AND state IN ('verified','unmatched','disputed'))
    OR NOT EXISTS (SELECT 1 FROM tenders WHERE id = NEW.tender_id AND branch_id = NEW.branch_id AND state IN ('verified','unmatched','disputed'))
  THEN RAISE(ABORT,'refund_exceeds_collected') END;
END;

CREATE TABLE accounts (
  code TEXT PRIMARY KEY NOT NULL,
  name_id TEXT NOT NULL,
  name_en TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('asset','liability','equity','revenue','expense'))
) STRICT;
INSERT INTO accounts VALUES
 ('1000','Kas laci','Cash drawer','asset'),
 ('1010','Bank','Bank','asset'),
 ('1100','Kliring QRIS','QRIS clearing','asset'),
 ('1110','Kliring kartu','Card clearing','asset'),
 ('1200','Persediaan','Inventory','asset'),
 ('2000','Utang usaha','Accounts payable','liability'),
 ('2100','Uang muka klien','Client deposits','liability'),
 ('2110','Paket prabayar','Prepaid packages','liability'),
 ('2120','Saldo hadiah dan kredit','Gift and store credit','liability'),
 ('2130','Membership diterima di muka','Unearned membership','liability'),
 ('2200','Tip terutang','Tips payable','liability'),
 ('2210','Komisi terutang','Commission payable','liability'),
 ('2300','Pajak terutang','Tax payable','liability'),
 ('2900','Dana belum cocok','Unmatched receipts','liability'),
 ('3000','Modal dan prive','Owner equity','equity'),
 ('4000','Pendapatan layanan','Service revenue','revenue'),
 ('4100','Pendapatan ritel','Retail revenue','revenue'),
 ('4200','Pendapatan membership','Membership revenue','revenue'),
 ('4300','Biaya pembatalan','Cancellation fees','revenue'),
 ('5000','Harga pokok produk ritel','Cost of retail goods','expense'),
 ('5100','Pemakaian bahan','Consumables used','expense'),
 ('5200','Komisi','Commission expense','expense'),
 ('5300','Biaya kanal pembayaran','Payment fees','expense'),
 ('5400','Susut dan selisih stok','Stock waste and variance','expense'),
 ('5500','Selisih kas','Cash over and short','expense'),
 ('5600','Kompensasi klien','Client goodwill','expense'),
 ('6000','Sewa','Rent','expense'),
 ('6100','Listrik dan air','Utilities','expense'),
 ('6200','Gaji','Wages','expense'),
 ('6300','Pemasaran','Marketing','expense'),
 ('6400','Perbaikan','Repairs','expense'),
 ('6900','Biaya operasional lain','Other operating costs','expense');
CREATE TABLE periods (
  branch_id TEXT NOT NULL REFERENCES branches(id),
  month TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','closed')),
  closed_by TEXT,
  closed_at INTEGER,
  PRIMARY KEY (branch_id, month)
) STRICT;
CREATE TABLE journals (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  date TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  memo TEXT NOT NULL DEFAULT '',
  posted INTEGER NOT NULL DEFAULT 0 CHECK (posted IN (0,1)),
  reverses TEXT REFERENCES journals(id),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  -- One posting per source event.
  UNIQUE (source_type, source_id)
) STRICT;
CREATE INDEX journal_date ON journals(branch_id, date);
CREATE TABLE entries (
  journal_id TEXT NOT NULL REFERENCES journals(id),
  seq INTEGER NOT NULL,
  account TEXT NOT NULL REFERENCES accounts(code),
  debit INTEGER NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit INTEGER NOT NULL DEFAULT 0 CHECK (credit >= 0),
  PRIMARY KEY (journal_id, seq),
  CHECK ((debit = 0) <> (credit = 0))
) STRICT;
CREATE INDEX entry_account ON entries(account, journal_id);
CREATE TRIGGER journal_period BEFORE INSERT ON journals BEGIN
  SELECT CASE WHEN EXISTS (SELECT 1 FROM periods WHERE branch_id = NEW.branch_id AND month = substr(NEW.date,1,7) AND state = 'closed')
  THEN RAISE(ABORT,'period_closed') END;
END;
CREATE TRIGGER journal_post BEFORE UPDATE ON journals BEGIN
  SELECT CASE WHEN OLD.posted = 1 THEN RAISE(ABORT,'journal_immutable') END;
  SELECT CASE WHEN NEW.posted = 1 AND (
    (SELECT COUNT(*) FROM entries WHERE journal_id = NEW.id) < 2 OR
    (SELECT SUM(debit) - SUM(credit) FROM entries WHERE journal_id = NEW.id) <> 0
  ) THEN RAISE(ABORT,'journal_unbalanced') END;
END;
CREATE TRIGGER journal_keep BEFORE DELETE ON journals BEGIN SELECT RAISE(ABORT,'journal_immutable'); END;
CREATE TRIGGER entry_insert BEFORE INSERT ON entries WHEN (SELECT posted FROM journals WHERE id = NEW.journal_id) = 1 BEGIN
  SELECT RAISE(ABORT,'journal_immutable');
END;
CREATE TRIGGER entry_update BEFORE UPDATE ON entries BEGIN SELECT RAISE(ABORT,'journal_immutable'); END;
CREATE TRIGGER entry_delete BEFORE DELETE ON entries BEGIN SELECT RAISE(ABORT,'journal_immutable'); END;

CREATE TABLE settlements (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  provider TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('qris','card')),
  statement_id TEXT NOT NULL,
  date TEXT NOT NULL,
  gross INTEGER NOT NULL,
  fee INTEGER NOT NULL,
  net INTEGER NOT NULL,
  bank_reference TEXT,
  bank_matched_at INTEGER,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (provider, statement_id)
) STRICT;
CREATE TABLE settlement_lines (
  id TEXT PRIMARY KEY NOT NULL,
  settlement_id TEXT NOT NULL REFERENCES settlements(id),
  reference TEXT NOT NULL,
  gross INTEGER NOT NULL,
  fee INTEGER NOT NULL,
  tender_id TEXT REFERENCES tenders(id),
  state TEXT NOT NULL CHECK (state IN ('matched','exception','resolved')),
  issue TEXT NOT NULL DEFAULT '',
  resolved_by TEXT,
  UNIQUE (settlement_id, reference)
) STRICT;
CREATE UNIQUE INDEX settled_once ON settlement_lines(tender_id) WHERE tender_id IS NOT NULL;

CREATE TABLE commission_rules (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  applies TEXT NOT NULL CHECK (applies IN ('service','product')),
  -- The most specific rule wins: staff and item, then staff, then item, then outlet default.
  ref_id TEXT,
  staff_id TEXT REFERENCES staff(id),
  rate_bps INTEGER NOT NULL CHECK (rate_bps BETWEEN 0 AND 10000),
  effective_from TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX commission_lookup ON commission_rules(branch_id, applies, effective_from);
CREATE TABLE payout_periods (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  date_from TEXT NOT NULL,
  date_to TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open','locked','paid')),
  locked_by TEXT,
  locked_at INTEGER,
  UNIQUE (branch_id, date_from),
  CHECK (date_from <= date_to)
) STRICT;
CREATE TABLE earnings (
  id TEXT PRIMARY KEY NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  staff_id TEXT NOT NULL REFERENCES staff(id),
  kind TEXT NOT NULL CHECK (kind IN ('commission','commission_reversal','tip','tip_reversal','adjustment')),
  -- Reversals are negative.
  amount INTEGER NOT NULL,
  date TEXT NOT NULL,
  invoice_line_id TEXT REFERENCES invoice_lines(id),
  rate_bps INTEGER,
  basis INTEGER,
  source TEXT NOT NULL,
  period_id TEXT REFERENCES payout_periods(id),
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (staff_id, kind, source)
) STRICT;
CREATE INDEX earning_staff ON earnings(branch_id, staff_id, date);
CREATE TABLE payout_statements (
  id TEXT PRIMARY KEY NOT NULL,
  period_id TEXT NOT NULL REFERENCES payout_periods(id),
  staff_id TEXT NOT NULL REFERENCES staff(id),
  commission INTEGER NOT NULL,
  adjustments INTEGER NOT NULL,
  tips INTEGER NOT NULL,
  total INTEGER NOT NULL,
  minutes_worked INTEGER,
  detail TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (period_id, staff_id)
) STRICT;
CREATE TRIGGER statement_frozen BEFORE UPDATE ON payout_statements BEGIN SELECT RAISE(ABORT,'period_locked'); END;

CREATE TABLE package_plans (
  id TEXT PRIMARY KEY NOT NULL,
  name_id TEXT NOT NULL,
  name_en TEXT NOT NULL,
  service_ids TEXT NOT NULL,
  branch_ids TEXT NOT NULL,
  visits INTEGER NOT NULL CHECK (visits BETWEEN 1 AND 100),
  price INTEGER NOT NULL CHECK (price >= 0),
  valid_days INTEGER NOT NULL CHECK (valid_days BETWEEN 1 AND 1095),
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','active','retired')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE TABLE packages (
  id TEXT PRIMARY KEY NOT NULL,
  plan_id TEXT NOT NULL REFERENCES package_plans(id),
  client_id TEXT NOT NULL REFERENCES clients(id),
  invoice_line_id TEXT UNIQUE REFERENCES invoice_lines(id),
  visits INTEGER NOT NULL,
  price INTEGER NOT NULL,
  terms TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  frozen_at INTEGER,
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','frozen','refunded')),
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX package_client ON packages(client_id);
CREATE TABLE package_uses (
  id TEXT PRIMARY KEY NOT NULL,
  package_id TEXT NOT NULL REFERENCES packages(id),
  visit_id TEXT NOT NULL REFERENCES visits(id),
  item_id TEXT NOT NULL REFERENCES visit_items(id),
  state TEXT NOT NULL CHECK (state IN ('reserved','used','released')),
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  decided_at INTEGER
) STRICT;
CREATE UNIQUE INDEX package_item ON package_uses(item_id) WHERE state <> 'released';
CREATE TRIGGER package_cap BEFORE INSERT ON package_uses BEGIN
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM packages WHERE id = NEW.package_id AND state = 'active' AND expires_at > unixepoch())
  THEN RAISE(ABORT,'package_unavailable') END;
  SELECT CASE WHEN (SELECT COUNT(*) FROM package_uses WHERE package_id = NEW.package_id AND state <> 'released')
    >= (SELECT visits FROM packages WHERE id = NEW.package_id)
  THEN RAISE(ABORT,'package_exhausted') END;
END;
CREATE TRIGGER package_once BEFORE UPDATE OF state ON package_uses WHEN OLD.state <> 'reserved' AND NEW.state <> OLD.state BEGIN
  SELECT RAISE(ABORT,'invalid_transition');
END;
CREATE TABLE membership_plans (
  id TEXT PRIMARY KEY NOT NULL,
  name_id TEXT NOT NULL,
  name_en TEXT NOT NULL,
  price INTEGER NOT NULL CHECK (price >= 0),
  period_days INTEGER NOT NULL CHECK (period_days BETWEEN 1 AND 366),
  service_discount_bps INTEGER NOT NULL DEFAULT 0 CHECK (service_discount_bps BETWEEN 0 AND 10000),
  terms_id TEXT NOT NULL,
  terms_en TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','active','retired'))
) STRICT;
CREATE TABLE memberships (
  id TEXT PRIMARY KEY NOT NULL,
  plan_id TEXT NOT NULL REFERENCES membership_plans(id),
  client_id TEXT NOT NULL REFERENCES clients(id),
  state TEXT NOT NULL CHECK (state IN ('active','frozen','cancelled','ended')),
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  frozen_at INTEGER,
  terms TEXT NOT NULL,
  invoice_line_id TEXT UNIQUE REFERENCES invoice_lines(id),
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
CREATE UNIQUE INDEX membership_live ON memberships(client_id) WHERE state IN ('active','frozen');
CREATE TABLE credit_accounts (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('gift','goodwill','referral')),
  client_id TEXT REFERENCES clients(id),
  code_hash TEXT UNIQUE,
  code_hint TEXT NOT NULL DEFAULT '',
  branch_id TEXT NOT NULL REFERENCES branches(id),
  expires_at INTEGER,
  state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','frozen','closed')),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) STRICT;
CREATE INDEX credit_client ON credit_accounts(client_id);
CREATE TABLE credit_entries (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL REFERENCES credit_accounts(id),
  amount INTEGER NOT NULL CHECK (amount <> 0),
  source TEXT NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (account_id, source)
) STRICT;
CREATE TRIGGER credit_floor BEFORE INSERT ON credit_entries WHEN NEW.amount < 0 BEGIN
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM credit_accounts WHERE id = NEW.account_id AND state = 'active' AND (expires_at IS NULL OR expires_at > unixepoch()))
  THEN RAISE(ABORT,'credit_unavailable') END;
  SELECT CASE WHEN (SELECT COALESCE(SUM(amount),0) FROM credit_entries WHERE account_id = NEW.account_id) + NEW.amount < 0
  THEN RAISE(ABORT,'credit_insufficient') END;
END;
CREATE TABLE points (
  id TEXT PRIMARY KEY NOT NULL,
  client_id TEXT NOT NULL REFERENCES clients(id),
  kind TEXT NOT NULL CHECK (kind IN ('earn','redeem','expire','reverse')),
  amount INTEGER NOT NULL CHECK (amount <> 0),
  source TEXT NOT NULL,
  policy TEXT NOT NULL DEFAULT '{}',
  expires_at INTEGER,
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  UNIQUE (client_id, kind, source)
) STRICT;
CREATE TRIGGER points_floor BEFORE INSERT ON points WHEN NEW.kind = 'redeem' BEGIN
  SELECT CASE WHEN (SELECT COALESCE(SUM(amount),0) FROM points WHERE client_id = NEW.client_id) + NEW.amount < 0
  THEN RAISE(ABORT,'points_insufficient') END;
END;
CREATE TRIGGER points_frozen BEFORE UPDATE OF kind, amount, source, policy, at ON points BEGIN SELECT RAISE(ABORT,'points_immutable'); END;
CREATE TABLE loyalty_policies (
  id TEXT PRIMARY KEY NOT NULL,
  -- Rupiah of net sales per point, value of one point, months until expiry, cap per sale in basis points.
  earn_per INTEGER NOT NULL CHECK (earn_per > 0),
  point_value INTEGER NOT NULL CHECK (point_value > 0),
  valid_days INTEGER NOT NULL CHECK (valid_days > 0),
  max_share_bps INTEGER NOT NULL CHECK (max_share_bps BETWEEN 1 AND 10000),
  effective_at INTEGER NOT NULL,
  created_by TEXT NOT NULL
) STRICT;
