// Encryption of backups, and the way back in when the pepper is lost. No network.
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';
import { readFileSync } from 'node:fs';

const MAGIC = Buffer.from('TBLBAK1\n');
const COST = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const TAG = 16;

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

export const PASSPHRASE = {
  options: { 'passphrase-file': { type: 'string', value: 'file', about: 'Read the passphrase from this file, or - for standard input' } },
  environment: [['BACKUP_PASSPHRASE', 'The passphrase, when no file is given']],
};

export function passphrase(file) {
  const value = file ? readFileSync(file === '-' ? 0 : file, 'utf8').replace(/\r?\n$/, '') : (process.env.BACKUP_PASSPHRASE ?? '');
  if (value.length < 20)
    throw new Error(
      'Give a passphrase of at least 20 characters with --passphrase-file or BACKUP_PASSPHRASE. Without it nobody can open the backup, so keep it apart from the file.',
    );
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

const text = (value) => `'${String(value).replaceAll("'", "''")}'`;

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
