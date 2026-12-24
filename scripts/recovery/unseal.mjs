// Usage: BACKUP_PASSPHRASE=… node scripts/recovery/unseal.mjs <file.backup> <file.sql>
// Writes the readable SQL for a real restore. It holds client details, so delete it afterwards.
import { readFileSync, writeFileSync } from 'node:fs';
import { open, passphrase } from './lib.mjs';

const [file, out] = process.argv.slice(2);
if (!file || !out) {
  console.error('Usage: node scripts/recovery/unseal.mjs <file.backup> <file.sql>');
  process.exit(1);
}
try {
  const { header, plain } = open(readFileSync(file), passphrase());
  writeFileSync(out, plain, { mode: 0o600, flag: 'wx' });
  console.log(`Wrote ${out}, the ${header.place} database from ${header.created}. Delete it after the restore.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
