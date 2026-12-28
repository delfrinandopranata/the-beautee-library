// Only after SESSION_PEPPER is lost for good. Writes the SQL that closes every team account and invites a new owner.
import { writeFileSync } from 'node:fs';
import { cli, WRONG_USE } from '../cli.mjs';
import { newOwner } from './lib.mjs';

const {
  args: [email, name, file],
} = cli({
  command: 'node scripts/recovery/new-owner.mjs',
  about: 'Write the SQL that closes every team account and invites a new owner. Only for when SESSION_PEPPER is lost for good.',
  args: [
    { name: 'email', about: 'Address the new owner signs in with' },
    { name: 'name', about: 'Name of the new owner' },
    { name: 'sql', about: 'The new file to write. An existing file is never replaced' },
  ],
  examples: ['node scripts/recovery/new-owner.mjs owner@example.com "Owner name" new-owner.sql'],
  docs: 'docs/operations/RECOVERY.md',
});
if (!/^[^\s@]+@[^\s@]+$/.test(email)) {
  console.error(`"${email}" is not an email address.\nSee node scripts/recovery/new-owner.mjs --help`);
  process.exit(WRONG_USE);
}
const { token, sql } = newOwner(email.toLowerCase(), name, Math.floor(Date.now() / 1000));
writeFileSync(file, sql, { mode: 0o600, flag: 'wx' });
console.log(`Wrote ${file}. It changes nothing until it is run against a database.\nAfter that, open this once within 72 hours on the salon's address:\n  /team/invite#${token}`);
