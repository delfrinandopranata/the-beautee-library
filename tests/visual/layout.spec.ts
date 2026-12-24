import type { Page } from '@playwright/test';
import { as, salon } from '../e2e/env.ts';
import { bill, ensureDrawer, outlet, person, product, retail } from '../e2e/finance-scene.ts';
import { expect, test } from '../e2e/fixtures.ts';
import { obscure, reachable } from './reach.ts';

/** Set by hand to prove that a covered button stops an update: VISUAL_OBSCURE=1 pnpm visual:update */
const COVERED = process.env.VISUAL_OBSCURE === '1';
const check = async (page: Page, name: string, within = 'main') => {
  if (COVERED) await obscure(page);
  const button = page.locator(within).getByRole('button', { name, exact: true }).filter({ visible: true });
  await expect(button).toHaveCount(1);
  await expect(button).toBeEnabled();
  await reachable(button);
};
const SCREENS = [
  { width: 360, height: 640 },
  { width: 390, height: 844 },
  { width: 1280, height: 860 },
];

/** An open bill with a line, as reception leaves it. */
async function draft(): Promise<string> {
  const desk = await person('desk');
  const { id } = await desk.post(`${outlet()}/sales`, { visitId: null });
  const { version } = await desk.get(`${outlet()}/sales/${id}`);
  const lines = [product(await retail('Sampo rambut berwarna dengan nama yang sangat panjang 250 ml', 185_000), 2)];
  await desk.put(`${outlet()}/sales/${id}/cart`, { clientId: null, lines, splits: {}, promo: null, tips: [], discounts: [], version });
  return id;
}

test.describe('at the till', () => {
  test.use(as('desk'));

  for (const size of SCREENS)
    test(`TBL-020: the checkout buttons can be reached at ${size.width} pixels`, async ({ page }) => {
      await page.setViewportSize(size);
      await ensureDrawer();
      await page.goto(`/team/till/${await draft()}`);
      await expect(page.getByRole('list', { name: 'Items' })).toContainText('Sampo rambut');
      await check(page, 'Issue the bill');
      // Still there after scrolling to the end of the bill.
      if (size.width < 1024) {
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        await check(page, 'Issue the bill');
      }

      const { id } = await bill([product(await retail('Sisir kayu', 40_000))]);
      await page.goto(`/team/till/${id}`);
      const cash = page.getByRole('button', { name: 'Cash', exact: true });
      await cash.scrollIntoViewIfNeeded();
      await reachable(cash);
      await cash.click();
      const sheet = page.getByRole('dialog');
      await sheet.getByLabel('Cash received').fill('50000');
      await check(page, 'Take cash', '[role=dialog]');
    });

  test('TBL-020: a deliberately covered checkout button fails this suite', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/team/till/${await draft()}`);
    const button = page.locator('[data-dock]').getByRole('button', { name: 'Issue the bill' });
    await expect(button).toBeEnabled();
    if (!COVERED) await reachable(button);
    await obscure(page);
    // The button is still in the page and visible, so an ordinary check passes. This one does not.
    await expect(button).toBeVisible();
    await expect(reachable(button)).rejects.toThrow('Button "Issue the bill" is covered by <div>');
    await page.evaluate(() => document.getElementById('cover')?.remove());
    await button.evaluate((el) => {
      el.style.transform = 'translateY(40px)';
    });
    await expect(reachable(button)).rejects.toThrow('is partly outside the screen');
  });
});

test('TBL-020: a client can go on with a booking on a small phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto(`/book?pick=${salon().service.cut}..&date=`);
  await check(page, 'Find a time');
});
