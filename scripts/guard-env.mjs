// Refuse a build whose environment points at another environment's database.
import { readFileSync } from 'node:fs';
import { cli, isMain } from './cli.mjs';
import { ENVIRONMENTS } from './deploy/config.mjs';

const path = process.env.WRANGLER_CONFIG ?? new URL('../apps/api/wrangler.jsonc', import.meta.url);

export function parseJsonc(text) {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      out += c;
      if (c === '\\') out += text[++i];
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i) + 1;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'));
}

export function check(config, name, placeholderOk = false) {
  const problems = [];
  const env = config.env?.[name];
  if (!env) return [`Unknown environment "${name}"`];
  if (env.vars?.ENVIRONMENT !== name) problems.push(`ENVIRONMENT must be "${name}"`);
  const mine = env.d1_databases ?? [];
  if (mine.length !== 1 || mine[0].binding !== 'DB') problems.push('Exactly one D1 database must be bound as DB');
  const zero = /^0{8}-/;
  if (!placeholderOk && mine.some((d) => zero.test(d.database_id))) problems.push('The D1 database id is still a placeholder');
  const others = [['local', config], ...Object.entries(config.env).filter(([k]) => k !== name)];
  for (const [other, e] of others) {
    for (const d of e.d1_databases ?? []) {
      for (const m of mine) {
        if (d.database_name === m.database_name || (!zero.test(d.database_id) && d.database_id === m.database_id)) problems.push(`"${name}" is bound to the ${other} database`);
      }
    }
    if (e.name === env.name) problems.push(`"${name}" would overwrite the ${other} Worker`);
  }
  if (env.r2_buckets?.length) problems.push('Private photo storage needs owner approval before it is bound');
  return problems;
}

if (isMain(import.meta.url)) {
  const {
    values,
    args: [target],
  } = cli({
    command: 'pnpm guard:env',
    about: "Refuse a build whose environment points at another environment's Worker or database.",
    args: [{ name: 'environment', about: 'Which settings to check', choices: ENVIRONMENTS }],
    options: { 'allow-placeholder': { type: 'boolean', about: 'Accept a database id that is not set yet' } },
    environment: [['WRANGLER_CONFIG', 'Another configuration file to check']],
    examples: ['pnpm guard:env preview'],
    docs: 'scripts/deploy/README.md',
  });
  const problems = check(parseJsonc(readFileSync(path, 'utf8')), target, values['allow-placeholder']);
  if (problems.length) {
    for (const p of problems) console.error(`✗ ${p}`);
    process.exit(1);
  }
  console.log(`✓ ${target} uses its own Worker and database`);
}
