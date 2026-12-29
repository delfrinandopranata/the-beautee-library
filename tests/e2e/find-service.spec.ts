import type { Page } from '@playwright/test';
import { checkPage, expect, test } from './fixtures.ts';

const FIVE = ['potong-rambut', 'warna-rambut', 'balayage', 'manikur-gel', 'rapikan-alis'];

/** Other tests add services to the shared salon, so these pages see its first five and as many more as a test needs. */
async function menu(page: Page, long: boolean) {
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  await page.route(/\/v1\/catalog(\?|$)/, async (route) => {
    const r = await route.fetch();
    const c = await r.json();
    const five = c.services.filter((s: { slug: string }) => FIVE.includes(s.slug));
    const cut = five.find((s: { slug: string }) => s.slug === 'potong-rambut');
    const more = [
      ['Creambath', 'Creambath', 40],
      ['Hair spa', 'Spa rambut', 75],
      ['Keratin', 'Keratin', 200],
    ].map(([en, id, minutes], n) => ({ ...cut, id: `${cut.id.slice(0, -1)}${n}x`, slug: `extra-${n}`, name: { id, en }, minutes }));
    await route.fulfill({ response: r, json: { ...c, services: long ? [...five, ...more] : five } });
  });
}

for (const width of [360, 1280])
  test(`a client finds a service by words and by time at ${width} px (TBL-041)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await menu(page, true);
    await page.goto('/');
    const main = page.getByRole('main');
    const lines = main.locator('a[href^="/services/"]');
    await expect(lines).toHaveCount(8);
    await checkPage(page);

    // Words of the other language count too, and so does the kind of service.
    await page.getByLabel('Search services').fill('kuku');
    await expect(lines).toHaveCount(1);
    await expect(main.getByText('1 service fits')).toBeVisible();
    await expect(main.getByRole('heading', { name: 'Hair', exact: true })).toHaveCount(0);
    await checkPage(page);

    await page.getByLabel('Search services').fill('hair');
    await page.getByLabel('Time you have').selectOption({ label: 'Up to 1 hr' });
    await expect(main.getByRole('link', { name: /Haircut/ })).toBeVisible();
    await expect(main.getByRole('link', { name: /Hair spa/ })).toHaveCount(0);
    const found = await lines.count();

    // Going back shows the same list. A new visit to the page starts with everything.
    await main.getByRole('link', { name: /Haircut/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Haircut' })).toBeVisible();
    await page.goBack();
    await expect(page.getByLabel('Search services')).toHaveValue('hair');
    await expect(lines).toHaveCount(found);

    await page.getByLabel('Search services').fill('zzz');
    await expect(main.getByText('No service fits.')).toBeVisible();
    await checkPage(page);
    await main.getByRole('button', { name: 'Show everything' }).click();
    await expect(lines).toHaveCount(8);
    await expect(page.getByLabel('Search services')).toBeFocused();
  });

test('a client finds a service while booking, and the next choice starts with the whole menu (TBL-041)', async ({ page }) => {
  await menu(page, true);
  await page.goto('/book');
  await page.getByLabel('Search services').fill('hairc');
  await expect(page.getByText('1 service fits')).toBeVisible();
  await checkPage(page);
  await page.getByRole('button', { name: /Haircut/ }).click();
  await expect(page.getByRole('button', { name: 'Remove Haircut' })).toBeVisible();
  await page.getByRole('button', { name: 'Add another service' }).click();
  await expect(page.getByLabel('Search services')).toHaveValue('');
  await expect(page.getByRole('button', { name: /Keratin/ })).toBeVisible();
});

test('a short menu has no search (TBL-041)', async ({ page }) => {
  await menu(page, false);
  await page.goto('/');
  await expect(page.getByRole('main').locator('a[href^="/services/"]')).toHaveCount(5);
  await expect(page.getByRole('searchbox')).toHaveCount(0);
});
