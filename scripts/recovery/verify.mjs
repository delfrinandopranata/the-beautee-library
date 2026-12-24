// What a restored database has to prove. Used by the local drill, and readable as the list a person follows.
import { createHash } from 'node:crypto';

const one = (db, sql) => Object.values(db.prepare(sql).get())[0];
const tables = (db) =>
  db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name")
    .all()
    .map((r) => r.name);

/** Row count and a fingerprint of the contents of every table. */
export function contents(db) {
  return Object.fromEntries(
    tables(db).map((name) => {
      const rows = db
        .prepare(`SELECT * FROM "${name}"`)
        .all()
        .map((r) => JSON.stringify(r))
        .sort();
      return [name, { rows: rows.length, hash: createHash('sha256').update(rows.join('\n')).digest('hex') }];
    }),
  );
}
const objects = (db) =>
  new Map(
    db
      .prepare(
        "SELECT type || ' ' || name AS id, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'",
      )
      .all()
      .map((r) => [r.id, r.sql.replace(/\s+/g, ' ').trim()]),
  );

/** The figures a person can also read off the running app. */
export const figures = (db) => ({
  visits: one(db, 'SELECT COUNT(*) FROM visits'),
  confirmed: one(db, "SELECT COUNT(*) FROM visits WHERE state = 'confirmed'"),
  activeClaims: one(db, "SELECT COUNT(*) FROM claims c JOIN visits v ON v.id = c.visit_id WHERE v.state IN ('confirmed','arrived','in_service')"),
  consentsGiven: one(db, 'SELECT COUNT(*) FROM consents WHERE granted = 1'),
  consentsRefused: one(db, 'SELECT COUNT(*) FROM consents WHERE granted = 0'),
  openDeposits: one(
    db,
    "SELECT COUNT(*) FROM tenders t JOIN visits v ON v.id = t.visit_id WHERE t.purpose = 'deposit' AND t.state = 'verified' AND v.state IN ('confirmed','arrived','in_service')",
  ),
  openDepositRupiah: one(
    db,
    "SELECT COALESCE(SUM(t.amount), 0) FROM tenders t JOIN visits v ON v.id = t.visit_id WHERE t.purpose = 'deposit' AND t.state = 'verified' AND v.state IN ('confirmed','arrived','in_service')",
  ),
  postedJournals: one(db, 'SELECT COUNT(*) FROM journals WHERE posted = 1'),
  debit: one(db, 'SELECT COALESCE(SUM(debit), 0) FROM entries'),
  credit: one(db, 'SELECT COALESCE(SUM(credit), 0) FROM entries'),
  triggers: one(db, "SELECT COUNT(*) FROM sqlite_master WHERE type = 'trigger'"),
});

/** A protection counts only when it still refuses the forbidden change. Needs a scratch copy, and rolls back. */
export function refuses(db, sql, reason) {
  db.exec('BEGIN');
  try {
    db.exec(sql);
    return false;
  } catch (e) {
    return String(e.message).includes(reason);
  } finally {
    db.exec('ROLLBACK');
  }
}

/** Compares a restored database with its source. Every entry of `checks` has the name used on the System page. */
export function verify(source, restored, scratch) {
  const [a, b] = [contents(source), contents(restored)];
  const same = (...names) => names.every((n) => a[n]?.hash === b[n]?.hash && a[n] !== undefined);
  const [x, y] = [figures(source), figures(restored)];
  const [was, is] = [objects(source), objects(restored)];
  const missing = [...was].filter(([id, sql]) => is.get(id) !== sql).map(([id]) => id);
  const unbalanced = one(restored, 'SELECT COUNT(*) FROM (SELECT journal_id FROM entries GROUP BY journal_id HAVING SUM(debit) <> SUM(credit))');
  const broken = restored.prepare('PRAGMA foreign_key_check').all().length;
  const damaged = one(restored, 'PRAGMA integrity_check') !== 'ok';
  const different = Object.keys({ ...a, ...b }).filter((n) => a[n]?.hash !== b[n]?.hash);
  const guards = {
    doubleBooking: refuses(
      scratch,
      "INSERT INTO claims (id, branch_id, visit_id, item_id, stage, resource_id, starts, ends) SELECT 'drill', c.branch_id, c.visit_id, c.item_id, 99, c.resource_id, c.starts, c.ends FROM claims c JOIN visits v ON v.id = c.visit_id WHERE v.state = 'confirmed' LIMIT 1",
      'resource_conflict',
    ),
    consentHistory: refuses(scratch, 'DELETE FROM consents', 'consent_immutable'),
    postedBooks: refuses(scratch, 'UPDATE entries SET debit = debit + 1 WHERE debit > 0', 'journal_immutable'),
  };
  return {
    checks: {
      bookings: x.visits > 0 && same('visits', 'visit_items'),
      claims: x.activeClaims > 0 && same('claims'),
      consents: x.consentsGiven > 0 && x.consentsRefused > 0 && same('consents'),
      deposits: x.openDeposits > 0 && same('tenders', 'deposit_events') && x.openDepositRupiah === y.openDepositRupiah,
      journals: x.postedJournals > 0 && same('journals', 'entries') && unbalanced === 0 && y.debit === y.credit,
      relations: broken === 0 && !damaged,
      protections: missing.length === 0 && Object.values(guards).every(Boolean),
    },
    source: x,
    restored: y,
    tables: Object.keys(a).length,
    rows: Object.values(b).reduce((n, t) => n + t.rows, 0),
    different,
    missing,
    guards,
  };
}
