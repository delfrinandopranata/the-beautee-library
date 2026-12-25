import AxeBuilder from '@axe-core/playwright';
import { test as base, expect, type Locator, type Page } from '@playwright/test';
import { address } from './salon.ts';

/** Every test fails on an uncaught error in the page, and comes from a network address of its own. */
export const test = base.extend({
  extraHTTPHeaders: async ({ baseURL: _ }, use) => use({ 'CF-Connecting-IP': address() }),
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await use(page);
    expect(errors, 'uncaught page errors').toEqual([]);
  },
});
export { expect };

/** WCAG 2.2 AA rules plus a check that the page itself never scrolls sideways. */
export async function checkPage(page: Page) {
  await page.waitForFunction(() => !document.querySelector('.animate-pulse'));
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
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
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
