-- Two more kinds of record get a period: ended invitations, which hold an email address, and queue entries
-- that never became a visit, which hold a name and phone. SQLite cannot widen a CHECK, so the table is rebuilt.
CREATE TABLE retention_rules_next (
  subject TEXT PRIMARY KEY NOT NULL CHECK (subject IN ('intakes','care_notes','photos','sessions','idempotency','notifications','guest_links','invites','queue_tickets','expired_holds')),
  days INTEGER NOT NULL CHECK (days BETWEEN 1 AND 3650),
  updated_by TEXT NOT NULL DEFAULT 'system'
) STRICT;
INSERT INTO retention_rules_next (subject, days, updated_by) SELECT subject, days, updated_by FROM retention_rules;
INSERT INTO retention_rules_next (subject, days) VALUES ('invites',30),('queue_tickets',30);
DROP TABLE retention_rules;
ALTER TABLE retention_rules_next RENAME TO retention_rules;
