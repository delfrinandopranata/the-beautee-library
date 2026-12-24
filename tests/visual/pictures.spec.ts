import { as } from '../e2e/env.ts';
import { expect, test } from '../e2e/fixtures.ts';

/** Few and small on purpose: one phone width, the parts where a regression is easy to miss, three looks. */
const PARTS = ['buttons', 'fields', 'choices', 'status', 'names', 'empty'] as const;

test.use({ ...as('owner'), viewport: { width: 390, height: 844 } });

for (const look of ['light', 'dark', 'contrast'] as const)
  test(`TBL-020: the gallery looks as approved, ${look}`, async ({ page }) => {
    await page.goto(`/team/gallery?look=${look}`);
    await expect(page.locator('[data-gallery]')).toHaveCount(9);
    // The bars that stay on the screen would lie over the middle of a tall part.
    await page.addStyleTag({ content: '.sticky { position: static !important } .fixed { display: none !important }' });
    await page.evaluate(() => document.fonts.ready);
    for (const part of PARTS) await expect.soft(page.locator(`[data-gallery="${part}"]`)).toHaveScreenshot(`${part}-${look}.png`);
  });
