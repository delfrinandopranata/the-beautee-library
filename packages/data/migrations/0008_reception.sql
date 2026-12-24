-- Reception and client accounts. Additive only.
-- The freed period an offer comes from, so a declined or expired offer can pass to the next person.
ALTER TABLE waitlist_offers ADD COLUMN slot_until INTEGER;
CREATE INDEX waitlist_client ON waitlist(client_id, state);
-- Phone numbers are typed with spaces, dashes and a plus sign. Lookups compare digits.
CREATE INDEX client_phone_digits ON clients(replace(replace(replace(phone, ' ', ''), '-', ''), '+', ''));
