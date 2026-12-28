// Writes the readable SQL for a real restore. It holds client details, so delete it afterwards.
import { readFileSync, writeFileSync } from 'node:fs';
import { cli } from '../cli.mjs';
import { open, PASSPHRASE, passphrase } from './lib.mjs';

const {
  values,
  args: [file, out],
} = cli({
  command: 'node scripts/recovery/unseal.mjs',
  about: 'Write the readable SQL of a backup for a real restore. It holds client details, so delete it afterwards.',
  args: [
    { name: 'backup', about: 'The encrypted file that backup.mjs made' },
    { name: 'sql', about: 'The new file to write. An existing file is never replaced' },
  ],
  options: PASSPHRASE.options,
  environment: PASSPHRASE.environment,
  examples: ['node scripts/recovery/unseal.mjs private-exports/beautee.backup private-exports/restore.sql'],
  docs: 'docs/operations/RECOVERY.md',
});
try {
  const { header, plain } = open(readFileSync(file), passphrase(values['passphrase-file']));
  writeFileSync(out, plain, { mode: 0o600, flag: 'wx' });
  console.log(`Wrote ${out}, the ${header.place} database from ${header.created}. Delete it after the restore.`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
