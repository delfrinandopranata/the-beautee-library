// Usage: node scripts/recovery/new-owner.mjs <email> <name> <file.sql>
// Only after SESSION_PEPPER is lost for good. Writes the SQL that closes every team account and invites a new owner.
import { writeFileSync } from 'node:fs';
import { newOwner } from './lib.mjs';

const [email, name, file] = process.argv.slice(2);
if (!/^[^\s@]+@[^\s@]+$/.test(email ?? '') || !name || !file) {
  console.error('Usage: node scripts/recovery/new-owner.mjs <email> <name> <file.sql>');
  process.exit(1);
}
const { token, sql } = newOwner(email.toLowerCase(), name, Math.floor(Date.now() / 1000));
writeFileSync(file, sql, { mode: 0o600, flag: 'wx' });
console.log(`Wrote ${file}. It changes nothing until it is run against a database.\nAfter that, open this once within 72 hours on the salon's address:\n  /team/invite#${token}`);
