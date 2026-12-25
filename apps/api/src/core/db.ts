export type SqlValue = string | number | null;

export interface Statement {
  sql: string;
  args: SqlValue[];
}

/** Tagged template. Every interpolation becomes a bound parameter. */
export function sql(strings: TemplateStringsArray, ...args: SqlValue[]): Statement {
  return { sql: strings.join('?'), args };
}

/** A condition that must hold when the batch commits. When false the whole batch is rolled back. */
export interface Guard {
  code: string;
  check: Statement;
}

/** `check` is a scalar expression, for example EXISTS (...) or (SELECT version FROM t WHERE id = ?) = ?. */
export function guard(code: string, check: Statement): Guard {
  return { code, check };
}

export function isGuard(x: Statement | Guard): x is Guard {
  return 'check' in x;
}

/** Insert many rows in one statement, staying clear of the 100-parameter limit. */
export function insertMany(table: string, columns: readonly string[], rows: readonly (readonly SqlValue[])[]): Statement[] {
  if (rows.length === 0) return [];
  const pick = columns.map((_, i) => `json_extract(value,'$[${i}]')`).join(',');
  return [
    {
      sql: `INSERT INTO ${table} (${columns.join(',')}) SELECT ${pick} FROM json_each(?) ORDER BY key`,
      args: [JSON.stringify(rows)],
    },
  ];
}

export function insert(table: string, row: Record<string, SqlValue>): Statement {
  const keys = Object.keys(row);
  return {
    sql: `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`,
    args: Object.values(row),
  };
}

export interface Usage {
  queries: number;
  read: number;
  written: number;
  /** Size of the database in bytes, as last reported with a result. */
  size: number;
}

export class Db {
  readonly usage: Usage = { queries: 0, read: 0, written: 0, size: 0 };
  constructor(private readonly d1: D1Database) {}

  private track(meta: D1Meta): void {
    this.usage.read += meta.rows_read ?? 0;
    this.usage.written += meta.rows_written ?? 0;
    this.usage.size = meta.size_after ?? this.usage.size;
  }

  private prepare(s: Statement): D1PreparedStatement {
    return this.d1.prepare(s.sql).bind(...s.args);
  }

  async all<T>(s: Statement): Promise<T[]> {
    this.usage.queries++;
    const r = await this.prepare(s).all<T>();
    this.track(r.meta);
    return r.results;
  }

  async one<T>(s: Statement): Promise<T | null> {
    return (await this.all<T>(s))[0] ?? null;
  }

  /** Several reads in one round trip. */
  async many(statements: readonly Statement[]): Promise<unknown[][]> {
    if (statements.length === 0) return [];
    this.usage.queries++;
    const results = await this.d1.batch(statements.map((s) => this.prepare(s)));
    for (const r of results) this.track(r.meta);
    return results.map((r) => r.results as unknown[]);
  }

  /** Atomic write. Guards run in the order given, alongside the statements. */
  async write(parts: readonly (Statement | Guard)[]): Promise<void> {
    if (parts.length === 0) return;
    this.usage.queries++;
    const results = await this.d1.batch(
      parts.map((p) =>
        isGuard(p) ? this.d1.prepare(`INSERT INTO guard (code, ok) SELECT '${p.code.replace(/\W/g, '')}', (${p.check.sql})`).bind(...p.check.args) : this.prepare(p),
      ),
    );
    for (const r of results) this.track(r.meta);
  }

  /** After a rolled back batch, find which guard no longer holds. */
  async failedGuard(parts: readonly (Statement | Guard)[]): Promise<string> {
    for (const p of parts) {
      if (!isGuard(p)) continue;
      const row = await this.one<{ ok: number | null }>({ sql: `SELECT (${p.check.sql}) AS ok`, args: p.check.args });
      if (!row?.ok) return p.code;
    }
    return 'stale_version';
  }
}

export function json<T>(text: string | null | undefined, fallback: T): T {
  if (!text) return fallback;
  return JSON.parse(text) as T;
}
