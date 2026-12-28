-- A rate that ends: from its first day on, this person or item has no rate of its own and the next general rate counts.
ALTER TABLE commission_rules ADD COLUMN ended INTEGER NOT NULL DEFAULT 0 CHECK (ended IN (0,1));
