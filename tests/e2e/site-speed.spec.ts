import { expect, test } from './fixtures.ts';

/** A phone on slow 4G, the way most guests arrive from a message or a map. */
const NETWORK = { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 };
const MAX_KB = 450;

for (const path of ['/', '/services/potong-rambut', '/book', '/visits', '/account', '/privacy'])
  test(`the first visit to ${path} stays light and steady, without the team's part of the app`, async ({ page, context }, info) => {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', NETWORK);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const files = new Map<string, string>();
    let bytes = 0;
    cdp.on('Network.responseReceived', (e) => files.set(e.requestId, new URL(e.response.url).pathname));
    cdp.on('Network.loadingFinished', (e) => {
      bytes += e.encodedDataLength;
    });
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
    const seen = await page.evaluate(
      () =>
        new Promise<{ first: number; largest: number; shift: number }>((done) => {
          const r = { first: performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0, largest: 0, shift: 0 };
          new PerformanceObserver((l) => {
            for (const e of l.getEntries()) r.largest = e.startTime;
          }).observe({ type: 'largest-contentful-paint', buffered: true });
          new PerformanceObserver((l) => {
            for (const e of l.getEntries()) r.shift += (e as PerformanceEntry & { value: number }).value;
          }).observe({ type: 'layout-shift', buffered: true });
          setTimeout(() => done(r), 300);
        }),
    );
    // Times depend on the machine, so they are written down. Size and movement do not, so they are held to a limit.
    info.annotations.push({ type: 'speed', description: `${path}: first ${Math.round(seen.first)} ms, largest ${Math.round(seen.largest)} ms, ${Math.round(bytes / 1024)} KB` });
    console.log(info.annotations.at(-1)?.description, `shift ${seen.shift.toFixed(3)}`);
    expect(bytes / 1024).toBeLessThan(MAX_KB);
    expect(seen.shift).toBeLessThan(0.1);
    // The texts of the team's screens load only when a guest page asks for a text that was left out of the guest's file.
    expect([...files.values()].filter((f) => /\/assets\/team-/.test(f))).toEqual([]);
  });

test('a page and the mark are fetched next to the app, not after it', async ({ page }) => {
  let start = () => {};
  const held = new Promise<void>((done) => {
    start = done;
  });
  await page.route(/\/assets\/index-[^/]*\.js/, async (route) => {
    await held;
    await route.continue();
  });
  const early = [/\/assets\/book-/, /\/assets\/day-strip-/, /\/assets\/site-/, /\/brand\/wordmark/].map((file) => page.waitForRequest(file));
  await page.goto('/book', { waitUntil: 'commit' });
  await Promise.all(early);
  start();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

test('a page that is slow to arrive leaves the menu of the site usable', async ({ page }) => {
  let arrive = () => {};
  const held = new Promise<void>((done) => {
    arrive = done;
  });
  await page.route(/\/assets\/book-/, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/book', { waitUntil: 'commit' });
  await expect(page.getByRole('main').getByRole('status')).toBeVisible();
  await expect(page.getByRole('link', { name: 'The Beautee Library' })).toBeVisible();
  arrive();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});
