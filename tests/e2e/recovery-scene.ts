import type { Page, Route } from '@playwright/test';
import { expect } from './fixtures.ts';

/** The server does the work, and its answer never reaches the page. Afterwards the line works again. */
export async function loseAnswers(page: Page, path: RegExp, times: number) {
  const seen = { keys: [] as string[], statuses: [] as number[] };
  const handle = async (route: Route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    seen.keys.push(route.request().headers()['idempotency-key'] ?? '');
    if (seen.keys.length > times) return route.fallback();
    const done = await route.fetch();
    seen.statuses.push(done.status());
    await route.abort('connectionreset');
  };
  await page.route(path, handle);
  return seen;
}

/** Everything that this page could have left on the device, as one text. */
export const onDevice = (page: Page) =>
  page.evaluate(async () => {
    const out: string[] = [JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage }), JSON.stringify(history.state), document.cookie, location.href];
    for (const { name } of await indexedDB.databases()) out.push(`database ${name}`);
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const r of await cache.keys()) if (new URL(r.url).pathname.startsWith('/v1/')) out.push(r.url, (await (await cache.match(r))?.text()) ?? '');
    }
    return out.join('\n');
  });

/** Give enough of a phone number: four digits alone turn up in the random ids of services. */
export async function keepsPrivate(page: Page, ...typed: string[]) {
  const kept = await onDevice(page);
  for (const text of typed) expect(kept).not.toContain(text);
  expect(kept).not.toMatch(/^database /m);
}
