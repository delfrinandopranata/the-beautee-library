-- A price that starts at a later moment. Both are set or neither is. Once the moment has passed, next_price is the price.
ALTER TABLE products ADD COLUMN next_price INTEGER CHECK (next_price > 0);
ALTER TABLE products ADD COLUMN next_price_at INTEGER CHECK ((next_price_at IS NULL) = (next_price IS NULL));
