#!/usr/bin/env node
/**
 * This repository is public, so nothing that opens a door may ever be committed.
 * Looks through every tracked file and prints the place of a find, never the find itself.
 */
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cli, isMain } from './cli.mjs';

/** Files that hold secrets by their nature, whatever is written in them. Samples with invented values end in .example. */
const FILES =
  /(^|\/)(\.env(\..+)?|\.dev\.vars(\..+)?|\.npmrc|\.netrc|id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?|service-account.*\.json|.+\.(pem|p12|pfx|key|keystore|jks|sqlite|sqlite3|db))$/i;

const TEXTS = {
  'private key': /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/,
  'GitHub token': /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/,
  'Cloudflare token': /\bcf(?:ut|at|k)_[A-Za-z0-9_-]{30,}|\bv1\.0-[0-9a-f]{24}-[0-9a-f]{100,}/,
  'AWS key': /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  'Google key': /\bAIza[A-Za-z0-9_-]{35}\b|\bGOCSPX-[A-Za-z0-9_-]{20,}/,
  'Slack token': /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/,
  'payment key': /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}|\bxnd_production_[A-Za-z0-9]{16,}|\bMid-server-[A-Za-z0-9_-]{16,}/,
  'npm token': /\bnpm_[A-Za-z0-9]{36}\b/,
  'AI service key': /\bsk-(?:ant|proj)-[A-Za-z0-9_-]{20,}/,
  'signed token': /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{20,}/,
  'password in an address': /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@'"`${}<>]+:[^\s/@'"`${}<>]{6,}@/i,
};
/** A name that says secret beside a long random value, such as `API_TOKEN = "f3a9..."`. */
const NAMED = /(?:secret|token|passw(?:or)?d|pepper|api_?key|private_?key|credential)[a-z0-9_]*["']?\s*[:=]\s*["'`]?([A-Za-z0-9+/_=-]{24,})/gi;

/** Finds that were looked at and are harmless. Each entry names one file, one kind and the reason. */
export const ALLOWED = [];

/** Average information per character. Words and repeated samples stay low, random values do not. */
export function randomness(text) {
  const seen = new Map();
  for (const c of text) seen.set(c, (seen.get(c) ?? 0) + 1);
  return [...seen.values()].reduce((sum, n) => sum - (n / text.length) * Math.log2(n / text.length), 0);
}
// Hexadecimal has 16 signs, so even a perfectly random value stays below 4 and often falls under the general limit.
const random = (value) => randomness(value) > (/^[0-9a-f]+$/i.test(value) ? 2.9 : 3.6) && /\d/.test(value) && /[a-z]/i.test(value);

/** @returns {{ line: number, kind: string }[]} */
export function scanText(text) {
  const found = [];
  text.split('\n').forEach((line, i) => {
    for (const [kind, pattern] of Object.entries(TEXTS)) if (pattern.test(line)) found.push({ line: i + 1, kind });
    for (const m of line.matchAll(NAMED)) if (random(m[1])) found.push({ line: i + 1, kind: 'named secret' });
  });
  return found;
}
export const secretFile = (path) => FILES.test(path) && !path.endsWith('.example');

export function scan(root, allowed = ALLOWED) {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\0')
    .filter(Boolean);
  const found = [];
  for (const file of files) {
    if (secretFile(file)) found.push({ file, line: 0, kind: 'secret file' });
    // Deleted in the working tree, or a link to somewhere else.
    if (!lstatSync(resolve(root, file), { throwIfNoEntry: false })?.isFile()) continue;
    const data = readFileSync(resolve(root, file));
    if (data.subarray(0, 8000).includes(0)) continue;
    for (const f of scanText(data.toString('utf8'))) found.push({ file, ...f });
  }
  return { files: files.length, found: found.filter((f) => !allowed.some((a) => a.file === f.file && a.kind === f.kind)) };
}

if (isMain(import.meta.url)) {
  cli({ command: 'node scripts/secret-scan.mjs', about: 'Look for keys, tokens and passwords in every tracked file. Prints the place of a find, never the find itself.' });
  const { files, found } = scan(fileURLToPath(new URL('..', import.meta.url)));
  for (const f of found) console.error(`${f.file}${f.line ? `:${f.line}` : ''}  ${f.kind}`);
  if (found.length) {
    console.error(
      `\n${found.length} possible secrets in tracked files. Replace each real one at its source first, because history keeps it. List a harmless one in ALLOWED with its reason.`,
    );
    process.exit(1);
  }
  console.log(`No secrets in ${files} tracked files.`);
}
