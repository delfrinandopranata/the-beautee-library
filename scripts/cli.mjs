// What every command of this repository shares, after https://clig.dev:
// help on -h and --help, a mistake explained on stderr with exit code 2, and secrets never taken from flags.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const WRONG_USE = 2;

/** True when this file was started by itself and not imported by a test or another script. */
export const isMain = (url) => Boolean(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(url);

/** Colour only for a person at a terminal who has not turned it off. */
export const colour = (stream = process.stdout, env = process.env) => Boolean(stream.isTTY) && !env.NO_COLOR && env.TERM !== 'dumb';

function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** The allowed word that was most likely meant, or undefined. */
export function nearest(word, allowed) {
  const [best] = allowed.map((a) => [distance(word, a), a]).sort((x, y) => x[0] - y[0]);
  return best && best[0] <= Math.max(1, Math.floor(word.length / 3)) ? best[1] : undefined;
}

export function helpText({ command, about, args = [], options = {}, environment = [], examples = [], docs }) {
  const flags = Object.entries({ ...options, help: { type: 'boolean', short: 'h', about: 'Show this help' } });
  const table = (rows) => {
    const width = Math.max(...rows.map(([name]) => name.length));
    return rows.map(([name, text]) => `  ${name.padEnd(width)}  ${text}`);
  };
  const usage = [command, ...args.map((a) => (a.optional ? `[${a.name}]` : `<${a.name}>`)), Object.keys(options).length ? '[options]' : ''].filter(Boolean).join(' ');
  const part = (title, lines) => (lines.length ? ['', title, ...lines] : []);
  return [
    about,
    '',
    'Usage',
    `  ${usage}`,
    ...part(
      'Examples',
      examples.map((e) => `  ${e}`),
    ),
    ...part('Arguments', args.length ? table(args.map((a) => [a.name, a.about + (a.choices ? ` (${a.choices.join(' or ')})` : '')])) : []),
    ...part('Options', table(flags.map(([name, o]) => [`${o.short ? `-${o.short}, ` : '    '}--${name}${o.type === 'string' ? ` <${o.value ?? 'value'}>` : ''}`, o.about]))),
    ...part('Environment', environment.length ? table(environment) : []),
    ...(docs ? ['', `More: ${docs}`] : []),
  ].join('\n');
}

/** Reads the arguments. Returns { values, args }, or { help } or { problem } for the caller to print. */
export function read(spec, argv) {
  const options = { ...spec.options, help: { type: 'boolean', short: 'h' } };
  if (argv.some((a) => a === '-h' || a === '--help')) return { help: helpText(spec) };
  const parsed = parseArgs({ args: argv, options, allowPositionals: true, strict: false, tokens: true });
  const values = {};
  for (const token of parsed.tokens) {
    if (token.kind !== 'option') continue;
    const known = options[token.name];
    if (!known) {
      const meant = nearest(token.name, Object.keys(options));
      return { problem: `Unknown option ${token.rawName}.${meant ? ` Did you mean --${meant}?` : ''}` };
    }
    if (known.type === 'string' && (!token.value || (!token.inlineValue && token.value.startsWith('--')))) return { problem: `${token.rawName} needs a value.` };
    if (known.type === 'boolean' && token.value !== undefined) return { problem: `${token.rawName} takes no value.` };
    values[token.name] = known.type === 'boolean' ? true : token.value;
  }
  const args = parsed.positionals;
  const wanted = spec.args ?? [];
  const missing = wanted.find((a, i) => !a.optional && args[i] === undefined);
  if (missing) return { problem: `Missing <${missing.name}>: ${missing.about}${missing.choices ? ` (${missing.choices.join(' or ')})` : ''}.` };
  if (args.length > wanted.length) return { problem: `Unexpected argument "${args[wanted.length]}".` };
  for (const [i, a] of wanted.entries()) {
    if (args[i] === undefined || !a.choices || a.choices.includes(args[i])) continue;
    const meant = nearest(args[i], a.choices);
    return { problem: `Unknown ${a.name} "${args[i]}". ${meant ? `Did you mean ${meant}?` : `Use ${a.choices.join(' or ')}.`}` };
  }
  return { values, args };
}

/** Reads the arguments of a running command. Prints help or the mistake and ends the process when there is nothing to run. */
export function cli(spec, argv = process.argv.slice(2)) {
  const found = read(spec, argv);
  if (found.help) {
    console.log(found.help);
    process.exit(0);
  }
  if (found.problem) {
    console.error([found.problem, spec.refusal, `See ${spec.command} --help`].filter(Boolean).join('\n'));
    process.exit(WRONG_USE);
  }
  return found;
}
