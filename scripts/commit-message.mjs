// Checks a commit message or pull request title against https://www.conventionalcommits.org/en/v1.0.0/
import { readFileSync } from 'node:fs';
import { cli, isMain } from './cli.mjs';

export const TYPES = {
  feat: 'something new for the people who use the app',
  fix: 'a fault repaired',
  perf: 'faster or lighter, with the same behaviour',
  refactor: 'code arranged differently, with the same behaviour',
  docs: 'documents only',
  test: 'tests only',
  build: 'packages, bundling or releases',
  ci: 'automatic checks',
  style: 'formatting only',
  chore: 'anything else that does not change the app',
  revert: 'an earlier change taken back',
};
const HEADER = /^(?<type>[a-z]+)(?:\((?<scope>[^()\s]+)\))?(?<breaking>!)?: (?<description>\S.*)$/i;
const FOOTER_BREAKING = /^BREAKING[ -]CHANGE(: | #)\S/;

export function parse(message) {
  // Git leaves its own notes in the file of a message, behind a #.
  const lines = message
    .replace(/\r/g, '')
    .split('\n')
    .filter((l) => !l.startsWith('# ') && l !== '#');
  while (lines.length && !lines[0].trim()) lines.shift();
  const found = HEADER.exec(lines[0] ?? '');
  if (!found) return { problems: ['The first line has to read "type(scope): description", for example "fix(web): keep the menu on its line".'] };
  const { scope, description } = found.groups;
  const type = found.groups.type.toLowerCase();
  const problems = [];
  if (!Object.hasOwn(TYPES, type)) problems.push(`Unknown type "${type}". Use ${Object.keys(TYPES).join(', ')}.`);
  if (lines[0].length > 100) problems.push(`The first line has ${lines[0].length} characters. Keep it within 100 and move the rest to the body.`);
  if (description.endsWith('.')) problems.push('The description ends without a full stop.');
  if (lines[1]?.trim()) problems.push('Leave one empty line between the first line and the body.');
  if (lines.some((l) => /^breaking[ -]change(: | #)/i.test(l) && !FOOTER_BREAKING.test(l))) problems.push('Write BREAKING CHANGE in capitals.');
  const breaking = Boolean(found.groups.breaking) || lines.slice(1).some((l) => FOOTER_BREAKING.test(l));
  return { type, scope, description, breaking, problems };
}

/** Messages that Git and GitHub write themselves. */
export const isAutomatic = (message) => /^(Merge |Revert "|fixup! |squash! )/.test(message);

if (isMain(import.meta.url)) {
  const { values, args } = cli({
    command: 'node scripts/commit-message.mjs',
    about: 'Check that a commit message follows Conventional Commits.',
    args: [{ name: 'file', about: 'File with the message, or - to read it from standard input', optional: true }],
    options: { message: { type: 'string', short: 'm', value: 'text', about: 'The message itself, for example a pull request title' } },
    examples: [
      'node scripts/commit-message.mjs --message "feat(web): show the next visit"',
      'git log -1 --format=%B | node scripts/commit-message.mjs -',
      'git config core.hooksPath .githooks   # check every commit on this computer',
    ],
    docs: 'CONTRIBUTING.md',
  });
  if (values.message === undefined && !args[0]) {
    console.error('Give a file, - or --message.\nSee node scripts/commit-message.mjs --help');
    process.exit(2);
  }
  const message = values.message ?? readFileSync(args[0] === '-' ? 0 : args[0], 'utf8');
  const { problems } = isAutomatic(message) ? { problems: [] } : parse(message);
  for (const p of problems) console.error(p);
  if (problems.length) {
    console.error('\nTypes:');
    for (const [type, text] of Object.entries(TYPES)) console.error(`  ${type.padEnd(9)} ${text}`);
    process.exitCode = 1;
  }
}
