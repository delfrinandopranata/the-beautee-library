// Pure checks on the Wrangler configuration. No network and no credentials.

export const ENVIRONMENTS = ['preview', 'production'];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REPEATED = /^([0-9a-f])\1*$/i;

// Services that can bill, or that the operating plan keeps off.
const METERED = [
  'ai', 'browser', 'containers', 'dispatch_namespaces', 'hyperdrive', 'images',
  'logpush', 'pipelines', 'queues', 'r2_buckets', 'send_email', 'vectorize', 'workflows',
];

/** Parses JSON with comments and trailing commas, leaving string contents alone. */
export function parseJsonc(text) {
  let out = '';
  for (let i = 0; i < text.length; ) {
    const c = text[i];
    if (c === '"') {
      let end = i + 1;
      while (end < text.length && text[end] !== '"') end += text[end] === '\\' ? 2 : 1;
      out += text.slice(i, end + 1);
      i = end + 1;
    } else if (text.startsWith('//', i)) {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2);
      if (end === -1) throw new Error('Unclosed comment in the Wrangler configuration.');
      i = end + 2;
    } else if (c === '}' || c === ']') {
      out = out.replace(/,\s*$/, '') + c;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return JSON.parse(out);
}

export function isRealDatabaseId(id) {
  return typeof id === 'string' && UUID.test(id) && !REPEATED.test(id.replaceAll('-', ''));
}

const databases = (section) => section?.d1_databases ?? [];
const isUsed = (value) =>
  Array.isArray(value) ? value.length > 0
    : value && typeof value === 'object' ? Object.values(value).some(isUsed)
      : Boolean(value);

/**
 * Returns what stops a deploy. `problems` always stop it. `pending` lists account
 * setup that is still missing, which a rehearsal can run without.
 */
export function inspect(config, target) {
  const problems = [];
  const pending = [];
  if (!ENVIRONMENTS.includes(target)) {
    return { problems: [`Unknown environment "${target}". Use ${ENVIRONMENTS.join(' or ')}.`], pending };
  }
  const env = config.env?.[target];
  if (!env) return { problems: [`The Wrangler configuration has no "${target}" environment.`], pending };

  const database = databases(env).find((d) => d.binding === 'DB');
  if (!database) {
    // Wrangler does not inherit bindings, so a missing one would only fail at run time.
    problems.push(`Environment "${target}" has no D1 binding named DB.`);
  } else {
    if (!isRealDatabaseId(database.database_id)) {
      pending.push(`Environment "${target}" has a placeholder database_id. Create the database and commit its id.`);
    }
    const others = [['the top level', config], ...Object.entries(config.env).filter(([name]) => name !== target)];
    for (const [name, section] of others) {
      for (const other of databases(section)) {
        const sameId = isRealDatabaseId(database.database_id) && other.database_id === database.database_id;
        if (sameId || (database.database_name && other.database_name === database.database_name)) {
          problems.push(`Environment "${target}" shares database "${database.database_name}" with ${name}.`);
        }
      }
    }
  }

  // Wrangler lets environments inherit some of these from the top level.
  for (const key of METERED) {
    if (isUsed(env[key]) || isUsed(config[key])) {
      problems.push(`"${key}" is configured. The Free operating plan keeps it off.`);
    }
  }
  if (env.limits?.cpu_ms ?? config.limits?.cpu_ms) {
    problems.push('"limits.cpu_ms" is configured. It needs the Workers Paid plan.');
  }
  return { problems, pending };
}

/** Reads the deployed address and version from Wrangler's machine-readable output. */
export function readDeployOutput(ndjson) {
  const entry = ndjson.split('\n').filter(Boolean).map((line) => JSON.parse(line)).find((e) => e.type === 'deploy');
  const target = entry?.targets?.find((t) => /^(https:\/\/)?[a-z0-9.-]+$/i.test(t));
  return {
    version: entry?.version_id,
    url: target && (target.startsWith('https://') ? target : `https://${target}`),
  };
}
