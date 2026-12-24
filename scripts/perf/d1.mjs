// A stand-in for the D1 binding on Node's own SQLite. It answers in process and adds up the time spent
// in the database, so that a request can be timed without it: on Cloudflare that work is not Worker CPU.
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const migrations = fileURLToPath(new URL('../../packages/data/migrations', import.meta.url));

export function openDatabase(file, { fresh = false } = {}) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = MEMORY; PRAGMA synchronous = OFF;');
  if (fresh)
    for (const name of readdirSync(migrations)
      .filter((f) => f.endsWith('.sql'))
      .sort())
      db.exec(readFileSync(resolve(migrations, name), 'utf8'));
  const prepared = new Map();
  const spent = { ms: 0, statements: 0 };
  const run = (text, args) => {
    let s = prepared.get(text);
    if (!s) {
      s = db.prepare(text);
      prepared.set(text, s);
    }
    spent.statements++;
    return { success: true, results: s.all(...args).map((r) => ({ ...r })), meta: { rows_read: 0, rows_written: 0 } };
  };
  const timed = (work) => {
    const t = performance.now();
    try {
      return work();
    } finally {
      spent.ms += performance.now() - t;
    }
  };
  const statement = (text, args = []) => ({
    text,
    args,
    bind: (...values) => statement(text, values),
    all: async () => timed(() => run(text, args)),
    run: async () => timed(() => run(text, args)),
    first: async () => timed(() => run(text, args).results[0] ?? null),
  });
  const binding = {
    prepare: (text) => statement(text),
    batch: async (list) =>
      timed(() => {
        db.exec('BEGIN');
        try {
          const out = list.map((s) => run(s.text, s.args));
          db.exec('COMMIT');
          return out;
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      }),
  };
  return { binding, spent, close: () => db.close() };
}
