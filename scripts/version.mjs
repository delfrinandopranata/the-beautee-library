// One version for the whole app, after https://semver.org/spec/v2.0.0.html
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cli, isMain } from './cli.mjs';
import { parse } from './commit-message.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
// The expression that semver.org suggests, without build metadata, which this app does not use.
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?$/;
export const isVersion = (v) => SEMVER.test(v);

/** The version after these commit messages. Below 1.0.0 a breaking change raises the middle number. */
export function next(version, messages) {
  const [major, minor, patch] = version.split('-')[0].split('.').map(Number);
  const read = messages.map(parse).filter((m) => m.problems.length === 0);
  const breaking = read.some((m) => m.breaking);
  if (breaking && major > 0) return `${major + 1}.0.0`;
  if (breaking || read.some((m) => m.type === 'feat')) return `${major}.${minor + 1}.0`;
  if (read.some((m) => m.type === 'fix' || m.type === 'perf')) return `${major}.${minor}.${patch + 1}`;
  return version;
}

export const files = (folder = root) => ['package.json', ...['apps', 'packages'].flatMap((d) => readdirSync(resolve(folder, d)).map((n) => `${d}/${n}/package.json`))];
const versionIn = (path) => JSON.parse(readFileSync(resolve(root, path), 'utf8')).version;

/** What does not agree with the version of the app. */
export function disagreements(version, found, changelog) {
  const problems = isVersion(version) ? [] : [`"${version}" is not a semantic version.`];
  for (const [path, v] of found) if (v !== version) problems.push(`${path} says ${v}, package.json says ${version}.`);
  const top = /^## \[?(\d[^\]\s]*)/m.exec(changelog)?.[1];
  if (top !== version) problems.push(`The newest version in CHANGELOG.md is ${top ?? 'missing'}, package.json says ${version}.`);
  return problems;
}

function git(...args) {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr.trim());
  return r.stdout;
}

if (isMain(import.meta.url)) {
  const { values } = cli({
    command: 'pnpm run version:app',
    about: 'Show the version of the app and the one its commits ask for next.',
    options: {
      check: { type: 'boolean', about: 'Fail when the packages or the changelog name another version' },
      set: { type: 'string', value: 'version', about: 'Write this version into every package' },
      json: { type: 'boolean', about: 'Print { version, next } for another program' },
    },
    examples: ['pnpm run version:app', 'pnpm run version:app --set 0.3.0', 'pnpm run version:app --check'],
    docs: 'CONTRIBUTING.md',
  });
  const version = versionIn('package.json');
  if (values.set !== undefined) {
    if (!isVersion(values.set)) {
      console.error(`"${values.set}" is not a semantic version, for example 0.3.0.`);
      process.exit(2);
    }
    for (const path of files()) {
      const text = readFileSync(resolve(root, path), 'utf8');
      writeFileSync(resolve(root, path), text.replace(/("version": ")[^"]*/, `$1${values.set}`));
    }
    console.log(`Every package is now ${values.set}. Name the changes in CHANGELOG.md next.`);
  } else if (values.check) {
    const problems = disagreements(
      version,
      files().map((f) => [f, versionIn(f)]),
      readFileSync(resolve(root, 'CHANGELOG.md'), 'utf8'),
    );
    for (const p of problems) console.error(p);
    if (problems.length) process.exitCode = 1;
    else console.log(`Version ${version}.`);
  } else {
    const since = git('log', '-1', '--format=%H', '-G"version": "', '--', 'package.json').trim();
    const messages = git('log', '--format=%B%x00', `${since}..HEAD`)
      .split('\0')
      .map((m) => m.trim())
      .filter(Boolean);
    const then = next(version, messages);
    if (values.json) console.log(JSON.stringify({ version, next: then }));
    else {
      console.log(`Version ${version}, with ${messages.length} commits since.`);
      console.log(then === version ? 'They ask for no new version.' : `They ask for ${then}. To take it: pnpm run version:app --set ${then}`);
    }
  }
}
