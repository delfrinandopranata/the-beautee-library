import { readFileSync } from 'node:fs';
import { as } from './env.ts';
import { expect, test } from './fixtures.ts';
import { type Colleague, checkQuiet, colleague, finished, outlet, paid, person } from './relations-scene.ts';

let who: Colleague;
const stamp = Date.now().toString(36).toUpperCase().slice(-5);
test.beforeAll(async () => {
  who = await colleague(`Laras Privasi ${stamp}`);
});
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.getItem('tbl.locale') ?? localStorage.setItem('tbl.locale', 'en'));
});
test.use(as('manager'));

test('a deletion waits for an identity check and an ended hold, then keeps the bill without the person (TBL-091)', async ({ page }) => {
  const name = `Wulan Hapus ${stamp}`;
  const v = await paid(who, name);
  await page.goto(`/team/clients/${v.clientId}`);
  await page.getByRole('button', { name: 'Record a data request' }).click();
  let sheet = page.getByRole('dialog');
  await sheet.getByText('Delete data', { exact: true }).click();
  await checkQuiet(page);
  await sheet.getByRole('button', { name: 'Save request' }).click();
  await expect(page.getByText('There is a request about personal data')).toBeVisible();
  await page.getByRole('button', { name: 'Hold deletion' }).click();
  sheet = page.getByRole('dialog');
  await sheet.getByText('Unresolved dispute').click();
  await sheet.getByLabel('Explanation').fill('Keluhan harga masih dibahas');
  await sheet.getByRole('button', { name: 'Hold deletion' }).click();
  await expect(page.getByText("This client's records are on hold")).toBeVisible();
  await checkQuiet(page);

  await page.goto('/team/privacy');
  await page.getByRole('button', { name: new RegExp(name) }).click();
  sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Identity confirmed' }).click();
  await expect(sheet.getByRole('radiogroup', { name: 'Check who is asking' })).toHaveAccessibleDescription('Choose one.');
  await sheet.getByText('Identity card seen at the salon').click();
  await sheet.getByRole('button', { name: 'Identity confirmed' }).click();
  await expect(sheet.getByText('1 hold on the records')).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Delete client data' })).toBeDisabled();
  await checkQuiet(page);
  await sheet.getByRole('button', { name: 'End hold' }).click();
  await expect(sheet.getByText('1 hold on the records')).toHaveCount(0);
  const forfeits = sheet.getByLabel('The client knows this and agrees to lose it');
  if (await forfeits.isVisible()) await forfeits.check();
  await sheet.getByLabel(`Delete the data of ${name} for good`).check();
  await sheet.getByRole('button', { name: 'Delete client data' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.goto(`/team/clients/${v.clientId}`);
  await expect(page.getByText("This person's details were deleted")).toBeVisible();
  await expect(page.getByText(name)).toHaveCount(0);
  await checkQuiet(page);
  // The money is still there, and names nobody.
  const sale = await (await person('desk')).get(`${outlet()}/sales/${v.saleId}`);
  expect(sale.totals.total).toBe(180_000);
  expect(JSON.stringify(sale)).not.toContain('Wulan');
});

test('hands over a copy without other guests, logs who opened what, and previews keeping periods (TBL-091)', async ({ page }) => {
  const name = `Tia Salinan ${stamp}`;
  const v = await finished(who, name);
  await finished(who, `Orang Lain ${stamp}`);
  await (await person('desk')).post(`${outlet()}/clients/${v.clientId}/privacy-requests`, { kind: 'access', detail: '' });
  // The manager hears of it, and the news opens the request.
  await page.goto('/team');
  await page.getByRole('button', { name: /^Notices/ }).click();
  await page
    .getByRole('dialog', { name: 'Notices' })
    .getByRole('button', { name: /A client wants to see their data/ })
    .first()
    .click();
  await expect(page).toHaveURL(/privacy\?request=/);
  await expect(page.getByRole('dialog', { name: 'See their data' })).toContainText(name);
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect(page).toHaveURL(/privacy$/);
  await checkQuiet(page);
  await page.getByRole('button', { name: new RegExp(name) }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByText('Called back on the number we have').click();
  await sheet.getByRole('button', { name: 'Identity confirmed' }).click();
  const wait = page.waitForEvent('download');
  await sheet.getByRole('button', { name: 'Download client data' }).click();
  const file = await wait;
  // The file name says nothing about the person.
  expect(file.suggestedFilename()).toBe('client-data.json');
  const text = readFileSync(await file.path(), 'utf8');
  expect(text).toContain(name);
  expect(text).not.toContain('Orang Lain');
  await sheet.getByRole('button', { name: 'Mark as done' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('tab', { name: 'Access log' }).click();
  await expect(page.getByRole('cell', { name: "Downloaded a client's data" }).first()).toBeVisible();
  await checkQuiet(page);
});

test.describe('the owner', () => {
  test.use(as('owner'));
  test('sees how much a keeping period would remove before saving it (TBL-091)', async ({ page }) => {
    await page.goto('/team/privacy');
    await page.getByRole('tab', { name: 'Keeping periods' }).click();
    await page.getByRole('button', { name: 'Change the period for Private photos' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByLabel('Keep for').fill('4000');
    await expect(sheet.getByText('Enter 1 to 3,650 days.')).toBeVisible();
    await sheet.getByLabel('Keep for').fill('730');
    await expect(sheet.getByText('No records are older than this yet.')).toBeVisible();
    await checkQuiet(page);
    await sheet.getByRole('button', { name: 'Save period' }).click();
    await expect(page.getByText('730 days')).toBeVisible();
    await checkQuiet(page);
  });
});
