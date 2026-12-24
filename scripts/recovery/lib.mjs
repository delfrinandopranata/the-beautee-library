// Encryption, checks and paths shared by the backup and the restore drill. No network.
import { spawnSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { resolve } from 'node:path';

export const root = resolve(import.meta.dirname, '../..');
const MAGIC = Buffer.from('TBLBAK1\n');
const COST = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const TAG = 16;

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

export function passphrase() {
  const value = process.env.BACKUP_PASSPHRASE ?? '';
  if (value.length < 20) throw new Error('Set BACKUP_PASSPHRASE to at least 20 characters. Without it nobody can open the backup, so keep it apart from the file.');
  return value;
}

/** File layout: magic, header length (4 bytes), header JSON, ciphertext, tag. The header is readable but cannot be changed. */
export function seal(plain, secret, meta) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const header = Buffer.from(JSON.stringify({ ...meta, sha256: sha256(plain), bytes: plain.length, salt: salt.toString('base64'), iv: iv.toString('base64') }));
  const length = Buffer.alloc(4);
  length.writeUInt32BE(header.length);
  const head = Buffer.concat([MAGIC, length, header]);
  const cipher = createCipheriv('aes-256-gcm', scryptSync(secret, salt, 32, COST), iv);
  cipher.setAAD(head);
  return Buffer.concat([head, cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
}

export function open(file, secret) {
  if (!file.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('This is not a backup file of this app.');
  const start = MAGIC.length + 4;
  const end = start + file.readUInt32BE(MAGIC.length);
  const header = JSON.parse(file.subarray(start, end).toString('utf8'));
  const decipher = createDecipheriv('aes-256-gcm', scryptSync(secret, Buffer.from(header.salt, 'base64'), 32, COST), Buffer.from(header.iv, 'base64'));
  decipher.setAAD(file.subarray(0, end));
  decipher.setAuthTag(file.subarray(-TAG));
  let plain;
  try {
    plain = Buffer.concat([decipher.update(file.subarray(end, -TAG)), decipher.final()]);
  } catch {
    throw new Error('The passphrase is wrong, or the file is damaged.');
  }
  if (sha256(plain) !== header.sha256) throw new Error('The contents do not match the checksum in the backup.');
  return { header, plain };
}

/**
 * What has to hold in a restored database. Each query returns the rows that break the rule,
 * by id only, so the output of a drill never shows client details.
 */
export const CHECKS = [
  ['Foreign keys resolve', 'SELECT "table" || \':\' || rowid AS id FROM pragma_foreign_key_check'],
  [
    'Upcoming visits still hold their time',
    `SELECT v.id FROM visits v WHERE v.state IN ('confirmed','arrived','in_service') AND v.ends > unixepoch()
      AND NOT EXISTS (SELECT 1 FROM claims c WHERE c.visit_id = v.id)`,
  ],
  [
    'Nobody and nothing is booked twice',
    `WITH active AS (SELECT c.* FROM claims c JOIN visits v ON v.id = c.visit_id
        WHERE v.state IN ('confirmed','arrived','in_service') OR (v.state = 'held' AND v.hold_expires > unixepoch()))
      SELECT a.id FROM active a JOIN active b ON b.resource_id = a.resource_id AND b.id > a.id AND a.starts < b.ends AND b.starts < a.ends`,
  ],
  ['Consents belong to a client', 'SELECT c.id FROM consents c LEFT JOIN clients k ON k.id = c.client_id WHERE k.id IS NULL'],
  [
    'Every posted journal balances',
    `SELECT j.id FROM journals j LEFT JOIN entries e ON e.journal_id = j.id WHERE j.posted = 1
      GROUP BY j.id HAVING COUNT(e.seq) < 2 OR SUM(e.debit) <> SUM(e.credit)`,
  ],
  [
    'The books cover every deposit still held',
    `SELECT b.id FROM branches b WHERE
      (SELECT COALESCE(SUM(e.credit - e.debit),0) FROM entries e JOIN journals j ON j.id = e.journal_id WHERE e.account = '2100' AND j.posted = 1 AND j.branch_id = b.id)
      < (SELECT COALESCE(SUM(CASE WHEN d.kind = 'verified' THEN d.amount WHEN d.kind IN ('applied','released','withheld','disputed') THEN -d.amount ELSE 0 END),0)
          FROM deposit_events d JOIN visits v ON v.id = d.visit_id WHERE v.branch_id = b.id)`,
  ],
  ['An owner can sign in', `SELECT 'none' AS id WHERE NOT EXISTS (SELECT 1 FROM users u JOIN grants g ON g.user_id = u.id WHERE g.role = 'owner' AND u.status = 'active')`],
];

/** Runs every check on a node:sqlite database. */
export function verify(db) {
  return CHECKS.map(([name, query]) => ({
    name,
    broken: db
      .prepare(query)
      .all()
      .map((r) => String(r.id)),
  }));
}

export function wrangler(args, options = {}) {
  const r = spawnSync('pnpm', ['--filter', './apps/api', 'exec', 'wrangler', ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' },
    maxBuffer: 256 * 1024 * 1024,
    ...options,
  });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`wrangler ${args.slice(0, 3).join(' ')} failed:\n${(r.stderr || r.stdout || '').slice(-2000)}`);
  return r.stdout ?? '';
}

/** Rows and definitions of an export, whatever order they were written in. */
export const contents = (dump) =>
  dump
    .split(/;\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .sort();

const text = (value) => `'${String(value).replaceAll("'", "''")}'`;

export function drillRecord({ started, finished, release, results, passed, by }) {
  const checks = JSON.stringify(results.map((r) => ({ name: r.name, broken: r.broken.length })));
  return `INSERT INTO recovery_drills (id, started_at, finished_at, source_release, checks, passed, actor) VALUES (${[text(`drl_${randomBytes(12).toString('hex')}`), started, finished, text(release), text(checks), passed ? 1 : 0, text(by)].join(', ')});\n`;
}

/**
 * For a restored database whose SESSION_PEPPER is gone. Passwords and authenticators cannot be checked without it,
 * so every team account is closed, its email freed for a new invitation, and one owner invitation opened.
 */
export function newOwner(handle, name, now) {
  const token = randomBytes(32).toString('base64url');
  const values = [
    text(`inv_${randomBytes(12).toString('hex')}`),
    // The app looks a link up by this form of its hash.
    text(createHash('sha256').update(token).digest('base64url')),
    "'staff'",
    text(handle),
    text(name),
    text('[{"role":"owner","branchId":null}]'),
    now + 72 * 3600,
    "'operator'",
  ];
  return {
    token,
    sql: [
      'UPDATE sessions SET revoked_at = unixepoch() WHERE revoked_at IS NULL;',
      'UPDATE invites SET revoked_at = unixepoch() WHERE used_at IS NULL AND revoked_at IS NULL;',
      'UPDATE staff SET user_id = NULL WHERE user_id IS NOT NULL;',
      "UPDATE users SET status = 'ended', handle = id || '.closed.' || handle WHERE kind = 'staff';",
      `INSERT INTO invites (id, token_hash, kind, handle, name, roles, expires_at, created_by) VALUES (${values.join(', ')});`,
      '',
    ].join('\n'),
  };
}
