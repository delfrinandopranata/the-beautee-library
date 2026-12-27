import type { Page } from '@playwright/test';
import { as } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use({ ...as('owner'), viewport: { width: 390, height: 844 } });
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
});

const down = (page: Page) => page.evaluate(() => Math.round(scrollY));

test('going back to a list keeps the search, the place and the opened entry (TBL-013)', async ({ page }) => {
  await page.goto('/team/services');
  await expect(
    page
      .getByRole('main')
      .getByRole('link', { name: /Haircut/ })
      .first(),
  ).toBeVisible();
  const rows = page.getByRole('main').locator('ul a[href^="/team/services/"]');
  const last = rows.last();
  const href = await last.getAttribute('href');
  await last.scrollIntoViewIfNeeded();
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  const was = await down(page);
  expect(was).toBeGreaterThan(100);

  // With the browser, and with the link above the service.
  for (const back of [() => page.goBack(), () => page.getByRole('main').getByRole('link', { name: 'Services and prices' }).click()]) {
    await page.locator(`main a[href="${href}"]`).click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect.poll(() => down(page)).toBe(0);
    await back();
    await expect(page).toHaveURL(/\/team\/services$/);
    await expect.poll(() => down(page)).toBe(was);
    await expect(page.locator(`main a[href="${href}"]`)).toBeFocused();
    await expect(page.locator(`main a[href="${href}"]`)).toBeInViewport();
  }

  await page.getByLabel('Search services').fill('hair');
  await rows.first().click();
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Services and prices');
  await page.goBack();
  await expect(page.getByLabel('Search services')).toHaveValue('hair');
  await checkPage(page);
});

test('a page opened from the menu starts at the top (TBL-013)', async ({ page }) => {
  await page.goto('/team/services');
  await expect(
    page
      .getByRole('main')
      .getByRole('link', { name: /Haircut/ })
      .first(),
  ).toBeVisible();
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('link', { name: 'Overview' }).click();
  await expect(page).toHaveURL(/overview$/);
  await expect.poll(() => down(page)).toBe(0);
});
