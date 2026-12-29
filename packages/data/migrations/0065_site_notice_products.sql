-- A short message on the website of an outlet, from its first to its last day.
CREATE TABLE branch_notices (
  branch_id TEXT PRIMARY KEY NOT NULL REFERENCES branches(id),
  text_id TEXT NOT NULL,
  text_en TEXT NOT NULL,
  date_from TEXT NOT NULL,
  date_to TEXT NOT NULL CHECK (date_to >= date_from),
  version INTEGER NOT NULL DEFAULT 1
) STRICT;
-- Whether clients see the product on the website, at the outlets that have kept it.
ALTER TABLE products ADD COLUMN shown INTEGER NOT NULL DEFAULT 0 CHECK (shown IN (0,1));
CREATE INDEX product_shown ON products(name) WHERE shown = 1;
