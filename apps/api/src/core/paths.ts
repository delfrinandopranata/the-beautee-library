import type { Result, Router } from 'hono/router';

interface Entry<T> {
  order: number;
  parts: string[];
  /** The path ends in /*, so anything below it matches. */
  open: boolean;
  value: T;
}

/**
 * Finds the route for a path. The general router builds one large expression from every route on the first
 * request of each isolate, which alone used several milliseconds. Here a route is filed by method and
 * number of segments, so there is nothing to build. It knows what this app uses: fixed segments, `:name`,
 * optional `:name?` at the end, and a closing `/*`.
 */
export class PathRouter<T> implements Router<T> {
  name = 'PathRouter';
  #count = 0;
  readonly #exact = new Map<string, Entry<T>[]>();
  readonly #open: { method: string; entry: Entry<T> }[] = [];

  add(method: string, path: string, value: T): void {
    if (/[{}]|\*./.test(path)) throw new Error(`Unsupported route path ${path}`);
    const parts = path.split('/').slice(1);
    const order = this.#count++;
    if (parts.at(-1) === '*') {
      this.#open.push({ method, entry: { order, parts: parts.slice(0, -1), open: true, value } });
      return;
    }
    for (;;) {
      const key = `${method} ${parts.length}`;
      const entry = { order, parts: parts.map((p) => p.replace(/\?$/, '')), open: false, value };
      const filed = this.#exact.get(key);
      if (filed) filed.push(entry);
      else this.#exact.set(key, [entry]);
      if (!parts.at(-1)?.endsWith('?')) return;
      parts.pop();
    }
  }

  match(method: string, path: string): Result<T> {
    const parts = path.split('/').slice(1);
    const hits: { order: number; hit: [T, Record<string, string>] }[] = [];
    const consider = (entry: Entry<T>) => {
      const params = capture(entry, parts);
      if (params) hits.push({ order: entry.order, hit: [entry.value, params] });
    };
    for (const m of [method, 'ALL']) for (const entry of this.#exact.get(`${m} ${parts.length}`) ?? []) consider(entry);
    for (const o of this.#open) if (o.method === method || o.method === 'ALL') consider(o.entry);
    // Several routes may fit one path. The one registered first answers.
    if (hits.length > 1) hits.sort((a, b) => a.order - b.order);
    return [hits.map((h) => h.hit)];
  }
}

function capture<T>({ parts, open }: Entry<T>, actual: string[]): Record<string, string> | null {
  if (open ? actual.length < parts.length : actual.length !== parts.length) return null;
  // The fixed words near the end differ most between routes, so they rule a route out soonest.
  for (let i = parts.length - 1; i >= 0; i--) {
    const wanted = parts[i] as string;
    if (wanted.startsWith(':') ? actual[i] === '' : wanted !== actual[i]) return null;
  }
  const params: Record<string, string> = Object.create(null);
  parts.forEach((p, i) => {
    if (p.startsWith(':')) params[p.slice(1)] = actual[i] as string;
  });
  return params;
}
