import { TrieRouter } from 'hono/router/trie-router';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { PathRouter } from '../src/core/paths.ts';
import { lazy, read, routes, write } from '../src/core/router.ts';

const app = buildApp();
const all = [
  ...routes.map((r) => ({ method: r.method.toUpperCase(), path: r.path })),
  { method: 'GET', path: '/robots.txt' },
  { method: 'GET', path: '/s/:locale/:branch/:one?/:two?' },
  { method: 'ALL', path: '/v1/*' },
];

describe('finding a route', () => {
  it('chooses the same routes, in the same order and with the same parameters as the general router', () => {
    const ours = new PathRouter<number>();
    const theirs = new TrieRouter<number>();
    all.forEach(({ method, path }, i) => {
      ours.add(method, path, i);
      theirs.add(method, path, i);
    });
    const samples = new Set([
      '/',
      '/v1',
      '/v1/',
      '/v1/nothing/here',
      '/v2/session',
      '/s/id',
      '/s/id/kemang',
      '/s/id/kemang/',
      '/s/id/kemang/tim/rani',
      '/s/id/a/b/c/d',
      '/robots.txt/',
    ]);
    for (const { path } of all) {
      const filled = path.replace(/:(\w+)\??/g, 'x_$1');
      samples
        .add(filled)
        .add(`${filled}/`)
        .add(`${filled}/more`)
        .add(path.replace(/:\w+\??/g, ''))
        .add(path.replace(/:\w+\??/g, 'today'));
    }
    const plain = (r: { match(m: string, p: string): any }, method: string, path: string) => r.match(method, path)[0].map(([v, p]: [number, object]) => [v, { ...p }]);
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])
      for (const path of samples) expect(plain(ours, method, path), `${method} ${path}`).toEqual(plain(theirs, method, path));
  });

  it('refuses a path form that it does not know', () => {
    expect(() => new PathRouter().add('GET', '/v1/:id{[0-9]+}', 1)).toThrow();
    expect(() => new PathRouter().add('GET', '/v1/*/x', 1)).toThrow();
  });

  it('answers unknown addresses with 404', async () => {
    expect((await app.request('/v1/unknown')).status).toBe(404);
  });
});

describe('schemas', () => {
  it('are built by the first request, never while the Worker starts', () => {
    // Every route passes a function. `built` counts how often one of them ran while all routes were registered.
    let built = 0;
    const before = routes.length;
    const counted = lazy(() => {
      built++;
      throw new Error('built too early');
    });
    read(app, { path: '/v1/test/lazy', tag: 'test', summary: '', access: 'public', query: counted, handler: async () => null });
    write(app, { path: '/v1/test/lazy', tag: 'test', summary: '', access: 'public', body: counted, handler: async () => ({ body: null, write: [], audit: [] }) });
    expect(built).toBe(0);
    routes.length = before;
  });

  it('are registered as functions by every route', () => {
    expect(routes.filter((r) => r.eager).map((r) => `${r.method} ${r.path}`)).toEqual([]);
  });
});
