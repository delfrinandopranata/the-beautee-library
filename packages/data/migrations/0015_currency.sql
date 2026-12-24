-- Ringgit beside rupiah. A column check cannot be changed, so the column is replaced. Every outlet so far used rupiah.
ALTER TABLE branches DROP COLUMN currency;
ALTER TABLE branches ADD COLUMN currency TEXT NOT NULL DEFAULT 'IDR' CHECK (currency IN ('IDR','MYR'));

-- The number without a leading 0, 62 or 60, so 0812…, 62812… and +62 812… match in either country.
DROP INDEX client_phone_key;
CREATE INDEX client_phone_key ON clients(
  CASE WHEN substr(replace(replace(replace(phone,' ',''),'-',''),'+',''),1,1) = '0' THEN substr(replace(replace(replace(phone,' ',''),'-',''),'+',''),2)
    WHEN substr(replace(replace(replace(phone,' ',''),'-',''),'+',''),1,2) IN ('62','60') THEN substr(replace(replace(replace(phone,' ',''),'-',''),'+',''),3)
    ELSE replace(replace(replace(phone,' ',''),'-',''),'+','') END
);
