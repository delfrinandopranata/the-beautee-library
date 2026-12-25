import type { Page } from '@playwright/test';
import { bookVisit, colleague, enter, finishVisit, outlet, person, startVisit } from './care-scene.ts';
import { as } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';

/** Follow a link of the menu, stay, and find the words again. */
async function asksAndKeeps(page: Page, label: string | RegExp, words: string) {
  const field = page.getByRole('textbox', { name: label });
  await field.fill(words);
  const address = page.url();
  await page.getByRole('complementary').getByRole('link').nth(1).click();
  const ask = page.getByRole('alertdialog', { name: 'Leave without saving?' });
  await expect(ask).toBeVisible();
  await checkPage(page);
  await ask.getByRole('button', { name: 'Back' }).click();
  expect(page.url()).toBe(address);
  await expect(field).toHaveValue(words);
}

test.describe('the owner', () => {
  test.use(as('owner'));

  test('TBL-015 leaving a page asks first while something on it is not saved', async ({ page }) => {
    await page.goto('/team/till-settings');
    await asksAndKeeps(page, /^Merchant name/, 'Not saved');
    await page.goto('/team/forms/new');
    await asksAndKeeps(page, 'Name in English', 'Not saved');
  });

  test('TBL-015 a client note asks until it is added, also on a reload', async ({ page }) => {
    const visit = await bookVisit('cut', (await colleague('Lestari Catat')).staffId, 'Ratna Catatan', 90);
    const { client } = await (await person('desk')).get(`${outlet()}/visits/${visit.id}`);
    await page.goto(`/team/clients/${client.id}`);
    await asksAndKeeps(page, 'New note', 'Likes jasmine tea');
    const asked = page.waitForEvent('dialog');
    const reload = page.evaluate(() => location.reload()).catch(() => null);
    const dialog = await asked;
    expect(dialog.type()).toBe('beforeunload');
    await dialog.dismiss();
    await reload;
    await expect(page.getByLabel('New note')).toHaveValue('Likes jasmine tea');
    await page.getByRole('button', { name: 'Add note' }).click();
    await expect(page.getByLabel('New note')).toHaveValue('');
    await page.getByRole('complementary').getByRole('link', { name: 'Arrivals' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Arrivals' })).toBeVisible();
  });
});

test('TBL-015 a treatment note is not lost by a tap on the menu', async ({ page }) => {
  const who = await colleague('Wulan Catat');
  const visit = await bookVisit('cut', who.staffId, 'Dewi Catatan', 0);
  await startVisit(who.api, visit);
  await enter(page, who.api);
  await page.goto(`/team/care/${visit.id}`);
  const notes = page.getByRole('tab', { name: 'Private notes' });
  await notes.click();
  await asksAndKeeps(page, 'Formula', '6N with 20 vol');
  // Nor by a look at the other tab.
  await page.getByRole('tab').first().click();
  await expect(page.getByRole('textbox', { name: 'Formula' })).toBeHidden();
  await notes.click();
  await expect(page.getByRole('textbox', { name: 'Formula' })).toHaveValue('6N with 20 vol');
});

test('TBL-015 a complaint note asks until it is added', async ({ page }) => {
  const who = await colleague('Ayu Keluhan');
  const visit = await bookVisit('cut', who.staffId, 'Sinta Keluhan');
  await startVisit(who.api, visit);
  await finishVisit(who.api, visit);
  const { id } = await (await person('desk')).post(`${outlet()}/cases`, { visitCode: visit.code, summary: 'Poni tidak rata' });
  await enter(page, await person('manager'));
  await page.goto(`/team/cases/${id}`);
  await asksAndKeeps(page, 'New note', 'Will call on Monday');
});
