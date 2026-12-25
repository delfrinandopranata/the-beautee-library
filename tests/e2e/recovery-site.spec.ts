import type { Page } from '@playwright/test';
import { day, member, outlet } from './desk-scene.ts';
import { salon } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { keepsPrivate, loseAnswers } from './recovery-scene.ts';

/** Days that no other file books on, so a time is only ever contested on purpose. */
const times = (page: Page) => page.getByRole('radiogroup', { name: 'Start time' });
const openTimes = async (page: Page, n: number) => {
  await page.goto(`/book?pick=${salon().service.manicure}.${salon().staff.mira}&date=${day(n)}&step=time`);
  await expect(times(page).getByRole('radio').first()).toBeAttached();
};
const choose = (page: Page, clock: string) => times(page).getByText(clock, { exact: true }).click();
const take = (page: Page) => page.getByRole('button', { name: /^Take / });
async function fill(page: Page, name: string, phone: string) {
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Phone number').fill(phone);
  await page.getByRole('checkbox', { name: 'I accept the price and the visit terms' }).click();
}
const visitsOf = async (name: string, n: number) => {
  const from = Date.parse(`${day(n)}T00:00:00+07:00`) / 1000;
  const { visits } = await (await member('desk')).get(`${outlet()}/calendar?from=${from}&to=${from + 86_400}`);
  return visits.filter((v: { client: string | null }) => v.client === name).length;
};

test('TBL-034 a booking whose answer was lost is found again, not booked twice', async ({ page }) => {
  await openTimes(page, 30);
  await choose(page, '10:00');
  await take(page).click();
  await fill(page, 'Laras Terputus', '0812 0000 7001');
  const sent = await loseAnswers(page, /\/v1\/bookings$/, 1);
  await page.getByRole('button', { name: 'Confirm visit' }).click();
  await expect(page.getByText('The connection dropped. Checking the result…')).toBeVisible();
  await expect(page).toHaveURL(/\/visit$/);
  await expect(page.getByText('Manicure').first()).toBeVisible();
  expect(sent.statuses).toEqual([201]);
  expect(sent.keys).toHaveLength(2);
  expect(new Set(sent.keys).size).toBe(1);
  expect(await visitsOf('Laras Terputus', 30)).toBe(1);
});

test('TBL-093 after a long outage the same press brings the booking that was already made', async ({ page }) => {
  test.slow();
  await openTimes(page, 31);
  await choose(page, '10:00');
  await take(page).click();
  await fill(page, 'Dian Terputus', '0812 0000 7002');
  await page.getByLabel(/^Note/).fill('Alergi lateks');
  const sent = await loseAnswers(page, /\/v1\/bookings$/, 4);
  await page.getByRole('button', { name: 'Confirm visit' }).click();
  await expect(page.getByText('The connection was lost before the result arrived.')).toBeVisible({ timeout: 20_000 });
  // The page neither claims a booking nor loses what was typed.
  await expect(page).toHaveURL(/\/book/);
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Dian Terputus');
  await expect(page.getByLabel(/^Note/)).toHaveValue('Alergi lateks');
  await checkPage(page);
  await keepsPrivate(page, 'Dian', 'lateks', '0000 7002', '00007002');
  await page.getByRole('button', { name: 'Confirm visit' }).click();
  await expect(page).toHaveURL(/\/visit$/);
  expect(new Set(sent.keys).size).toBe(1);
  expect(sent.statuses).toEqual([201, 200, 200, 200]);
  expect(await visitsOf('Dian Terputus', 31)).toBe(1);
});

test('TBL-093 an outage cannot confirm a contested time', async ({ page, context, browser }) => {
  test.slow();
  await openTimes(page, 32);
  await choose(page, '11:00');
  await context.setOffline(true);
  await expect(page.getByText('You are offline. Changes cannot be saved yet.')).toBeVisible();
  await take(page).click();
  await expect(page.getByText('The connection was lost before the result arrived.')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Choose a day and time' })).toBeVisible();

  // Meanwhile someone with a connection books that very time.
  const other = await (await browser.newContext()).newPage();
  await openTimes(other, 32);
  await choose(other, '11:00');
  await take(other).click();
  await fill(other, 'Wening Cepat', '0812 0000 7003');
  await other.getByRole('button', { name: 'Confirm visit' }).click();
  await expect(other).toHaveURL(/\/visit$/);
  await other.context().close();

  await context.setOffline(false);
  await expect(page.getByText('You are offline. Changes cannot be saved yet.')).toBeHidden();
  await take(page).click();
  await expect(page.getByRole('status').filter({ hasText: 'This time was just taken' })).toBeVisible();
  await expect(times(page).getByText('11:00', { exact: true })).toHaveCount(0);
  await choose(page, '09:00');
  await take(page).click();
  await expect(page.getByRole('heading', { name: 'Review and confirm' })).toBeVisible();
});

test('TBL-034 two guests take the last time at the same moment and exactly one gets it', async ({ browser }) => {
  const pages = await Promise.all([0, 1].map(async () => (await browser.newContext()).newPage()));
  await Promise.all(pages.map((p) => openTimes(p, 33)));
  await Promise.all(pages.map((p) => choose(p, '09:00')));
  await Promise.all(pages.map((p) => take(p).click()));
  const got = (p: Page) => p.getByRole('heading', { name: 'Review and confirm' });
  const missed = (p: Page) => p.getByRole('status').filter({ hasText: 'This time was just taken' });
  await Promise.all(pages.map((p) => expect(got(p).or(missed(p))).toBeVisible()));
  const winners = await Promise.all(pages.map((p) => got(p).isVisible()));
  expect(winners.filter(Boolean)).toHaveLength(1);
  const [first, second] = winners[0] ? pages : [...pages].reverse();
  await fill(first as Page, 'Satu Tempat', '0812 0000 7004');
  await (first as Page).getByRole('button', { name: 'Confirm visit' }).click();
  await expect(first as Page).toHaveURL(/\/visit$/);
  await expect(times(second as Page).getByText('09:00', { exact: true })).toHaveCount(0);
  expect(await visitsOf('Satu Tempat', 33)).toBe(1);
  await Promise.all(pages.map((p) => p.context().close()));
});

test.describe('with the app installed', () => {
  test.use({ serviceWorkers: 'allow' });
  test('TBL-093 an unsent form survives a reconnect and is never written to the device', async ({ page, context }) => {
    await page.goto('/');
    await page.evaluate(() => navigator.serviceWorker.ready);
    await openTimes(page, 33);
    await choose(page, '11:00');
    await take(page).click();
    await fill(page, 'Rahasia Kenanga', '0812 0000 7005');
    await page.getByLabel(/^Note/).fill('Kulit kepala sensitif');
    await context.setOffline(true);
    await expect(page.getByText('You are offline. Changes cannot be saved yet.')).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByText('You are offline. Changes cannot be saved yet.')).toBeHidden();
    await expect(page.getByLabel('Name', { exact: true })).toHaveValue('Rahasia Kenanga');
    await expect(page.getByLabel(/^Note/)).toHaveValue('Kulit kepala sensitif');
    await expect(page.getByRole('checkbox', { name: 'I accept the price and the visit terms' })).toBeChecked();
    await keepsPrivate(page, 'Kenanga', 'sensitif', '0000 7005', '00007005');
    await page.getByRole('button', { name: 'Confirm visit' }).click();
    await expect(page).toHaveURL(/\/visit$/);
    await keepsPrivate(page, 'Kenanga', 'sensitif', '0000 7005', '00007005');
  });
});
