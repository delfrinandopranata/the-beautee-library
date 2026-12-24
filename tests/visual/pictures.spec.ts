import type { Page } from '@playwright/test';
import { as } from '../e2e/env.ts';
import { expect, test } from '../e2e/fixtures.ts';

/** Few and small on purpose: one phone width, the parts where a regression is easy to miss, three looks. */
const PARTS = ['buttons', 'fields', 'choices', 'status', 'names', 'empty'] as const;

/** The bars that stay on the screen would lie over the middle of a tall part. */
const settle = async (page: Page) => {
  await expect(page.locator('[data-gallery]')).toHaveCount(9);
  await page.addStyleTag({ content: '.sticky { position: static !important } .fixed { display: none !important }' });
  await page.evaluate(() => document.fonts.ready);
};

test.use({ ...as('owner'), viewport: { width: 390, height: 844 } });

for (const look of ['light', 'dark', 'contrast'] as const)
  test(`TBL-020: the gallery looks as approved, ${look}`, async ({ page }) => {
    await page.goto(`/team/gallery?look=${look}`);
    await settle(page);
    for (const part of PARTS) await expect.soft(page.locator(`[data-gallery="${part}"]`)).toHaveScreenshot(`${part}-${look}.png`);
  });

// Indonesian words are longer, and 320 pixels is the narrowest screen the app supports.
test('TBL-012: the gallery looks as approved on a small phone in Indonesian', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'id'));
  await page.goto('/team/gallery?look=light');
  await expect(page.locator('html')).toHaveAttribute('lang', 'id');
  await settle(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  for (const part of PARTS) await expect.soft(page.locator(`[data-gallery="${part}"]`)).toHaveScreenshot(`${part}-small-id.png`);
});
