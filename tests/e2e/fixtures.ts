import AxeBuilder from '@axe-core/playwright';
import { test as base, expect, type Locator, type Page, type Request, type Response } from '@playwright/test';
import { address } from './salon.ts';

/** Every test fails on an uncaught error in the page, and comes from a network address of its own. */
export const test = base.extend({
  extraHTTPHeaders: async ({ baseURL: _ }, use) => use({ 'CF-Connecting-IP': address() }),
  page: async ({ page, browserName }, use, info) => {
    // Now and then Firefox shows the page in full while Playwright's own wait never ends, neither for the load nor for the
    // start of the page. The page is then known by its answer and by being shown, and is asked itself whether it is complete.
    // Playwright still counts such a page as on its way, and every later check waits for it. Asking for the page again ends that.
    // https://github.com/microsoft/playwright/issues/42183
    if (browserName === 'firefox') {
      const goto = page.goto.bind(page);
      page.goto = async (url, options) => {
        for (let again = 2; ; again--) {
          const shown = Promise.withResolvers<Response>();
          const heard = (r: Response) => {
            if (r.request().isNavigationRequest() && r.frame() === page.mainFrame() && r.status() >= 200 && (r.status() < 300 || r.status() >= 400))
              page.once('framenavigated', () => shown.resolve(r));
          };
          page.on('response', heard);
          const own = goto(url, { ...options, waitUntil: 'commit' });
          const ended = own.then(
            () => true,
            () => true,
          );
          const answer = await Promise.race([own, shown.promise]).finally(() => page.off('response', heard));
          await page.waitForFunction(() => document.readyState === 'complete');
          if (again === 0 || (await Promise.race([ended, new Promise<false>((done) => setTimeout(done, 1000, false))]))) return answer;
          console.log(`Asked again for ${url}: the page was shown, but Playwright still waited for it`);
        }
      };
    }
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // A page that never finishes loading says in the log what it was still waiting for.
    const open = new Map<Request, number>();
    const born = Date.now();
    const steps: string[] = [];
    const step = (what: string) => steps.push(`${what} at ${Date.now() - born} ms`);
    let asked = 0;
    page.on('request', (r) => {
      open.set(r, Date.now());
      asked++;
      if (r.isNavigationRequest() && r.frame() === page.mainFrame()) step(`asked for ${new URL(r.url()).pathname}`);
    });
    page.on('response', (r) => {
      if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) step(`answered ${r.status()}`);
    });
    page.on('framenavigated', (f) => {
      if (f === page.mainFrame()) step(`shows ${new URL(f.url()).pathname}`);
    });
    page.on('domcontentloaded', () => step('content ready'));
    page.on('load', () => step('loaded'));
    page.on('requestfinished', (r) => open.delete(r));
    page.on('requestfailed', (r) => open.delete(r));
    await use(page);
    if (info.status === 'timedOut') {
      const left = [...open].map(([r, at]) => `${r.method()} ${new URL(r.url()).pathname} for ${Date.now() - at} ms`);
      const state = await Promise.race([
        page.evaluate(() => `${document.readyState} at ${location.pathname}`).catch((e: Error) => e.message.split('\n')[0]),
        new Promise<string>((done) => setTimeout(done, 2000, 'no answer from the page')),
      ]);
      console.log(`Timed out: ${info.title}. Unanswered requests: ${left.join(', ') || 'none'} of ${asked}. Page: ${state}. Last steps: ${steps.slice(-12).join(', ') || 'none'}`);
    }
    expect(errors, 'uncaught page errors').toEqual([]);
  },
});
export { expect };

/**
 * A field that happens to be scrolled halfway under the bar at the top measures as too small, which depends on how far the page
 * was scrolled and so on what other tests left in a list above it. It is measured again in the middle of the screen, where nothing covers it.
 */
async function staysSmall(page: Page, target: string[]): Promise<boolean> {
  const selector = target.at(-1) ?? 'body';
  const place = await page.evaluate(() => scrollY);
  await page
    .locator(selector)
    .first()
    .evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const { violations } = await new AxeBuilder({ page }).include(selector).withRules(['target-size']).analyze();
  await page.evaluate((y) => scrollTo({ top: y, behavior: 'instant' }), place);
  return violations.length > 0;
}

/**
 * A message in the corner leaves after a few seconds, and one that starts to fade while the colours are being measured counts as
 * too pale. One that stays is judged like everything else.
 */
const isLeaving = (page: Page, target: string[]) =>
  page.evaluate((selector) => {
    const e = document.querySelector(selector);
    return e ? e.closest<HTMLElement>('[data-sonner-toast]')?.dataset.removed === 'true' : /data-(title|description|sonner)/.test(selector);
  }, target.at(-1) ?? 'body');

/** WCAG 2.2 AA rules plus a check that the page itself never scrolls sideways. */
export async function checkPage(page: Page) {
  // A list is dimmed while the answer to a new filter is on its way.
  await page.waitForFunction(() => !document.querySelector('.animate-pulse, [aria-busy=true]:not(button)'));
  // Colours are judged at rest, not halfway through a fade. Endless animations are not waited for.
  // A change of theme or size starts its fades with the next frame, so two frames pass before looking for them.
  await page.evaluate(async () => {
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => Number.isFinite(Number(a.effect?.getComputedTiming().endTime)))
        .map((a) => a.finished.catch(() => null)),
    );
  });
  const found = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  const violations = [];
  for (const v of found.violations) {
    const nodes = [];
    for (const n of v.nodes) {
      const target = n.target as string[];
      if (v.id === 'target-size' ? await staysSmall(page, target) : v.id !== 'color-contrast' || !(await isLeaving(page, target))) nodes.push(n);
    }
    if (nodes.length) violations.push({ ...v, nodes });
  }
  expect(
    violations.map(
      (v) =>
        `${v.id}: ${v.nodes
          .map((n) => n.target.join(' '))
          .slice(0, 4)
          .join(' | ')}`,
    ),
  ).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'sideways scroll').toBeLessThanOrEqual(0);
}

/** Fail when anything lies over a control once it is scrolled to, such as a fixed bar, a message or another panel. */
export async function expectUncovered(control: Locator) {
  await control.scrollIntoViewIfNeeded();
  const cover = await control.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const inset = 4;
    const points = [
      [r.left + r.width / 2, r.top + r.height / 2],
      [r.left + inset, r.top + r.height / 2],
      [r.right - inset, r.top + r.height / 2],
      [r.left + r.width / 2, r.top + inset],
      [r.left + r.width / 2, r.bottom - inset],
    ] as const;
    for (const [x, y] of points) {
      if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return `the edge of the screen at ${Math.round(x)},${Math.round(y)}`;
      const top = document.elementFromPoint(x, y);
      if (!top || !(el.contains(top) || top.contains(el))) return `<${top?.tagName.toLowerCase()} class="${top?.getAttribute('class') ?? ''}">`;
    }
    return null;
  });
  expect(cover, `${control} is covered`).toBeNull();
}
