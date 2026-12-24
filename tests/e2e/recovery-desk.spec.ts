import { day, member, outlet, phone } from './desk-scene.ts';
import { as } from './env.ts';
import { bill, bookVisit, colleague, ensureDrawer, product, retail } from './finance-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { keepsPrivate, loseAnswers } from './recovery-scene.ts';

test.use(as('desk'));

test('TBL-093 a cash payment whose answer was lost is taken once', async ({ page }) => {
  await ensureDrawer();
  const b = await bill([product(await retail('Sisir kayu', 45_000))]);
  await page.goto(`/team/till/${b.id}`);
  await page.getByRole('button', { name: 'Cash', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Cash received').fill('50000');
  const sent = await loseAnswers(page, /\/tenders$/, 1);
  await sheet.getByRole('button', { name: 'Take cash' }).click();
  await expect(page.getByText('The connection dropped. Checking the result…')).toBeVisible();
  await expect(page.getByText('Paid', { exact: true }).first()).toBeVisible();
  expect(sent.statuses).toEqual([201]);
  expect(new Set(sent.keys).size).toBe(1);
  const s = await (await member('desk')).get(`${outlet()}/sales/${b.id}`);
  expect([s.payments.length, s.totals.due]).toEqual([1, 0]);
});

test('TBL-093 a check-in whose answer was lost is one arrival, also when pressed again after the outage', async ({ page }) => {
  test.slow();
  const who = await colleague('Nira Pulih');
  const v = await bookVisit('cut', who.staffId, 'Tiara Tiba');
  await page.goto('/team/arrivals');
  const row = page.getByRole('listitem').filter({ hasText: 'Tiara Tiba' });
  const sent = await loseAnswers(page, /\/arrive$/, 4);
  await row.getByRole('button', { name: 'Check in' }).click();
  const known = page.getByRole('dialog', { name: 'Make sure this is Tiara Tiba' }).getByRole('button', { name: 'I know this client' });
  await known.click();
  await expect(page.getByText('The connection was lost before the result arrived.')).toBeVisible({ timeout: 20_000 });
  const seen = async () => (await member('desk')).get(`${outlet()}/visits/${v.id}`);
  const before = await seen();
  expect(before.state).toBe('arrived');
  // The list may already show the arrival. While the question is still open, the same answer is given again.
  if (await known.isVisible()) await known.click();
  await expect(row.getByText('Arrived')).toBeVisible();
  expect(new Set(sent.keys).size).toBe(1);
  const after = await seen();
  expect([after.state, after.version]).toEqual(['arrived', before.version]);
});

test('TBL-093 a visit that reception was typing survives a reconnect and is booked once', async ({ page, context }) => {
  const number = phone();
  await page.goto(`/team/calendar/new?date=${day(14)}`);
  await page.getByRole('button', { name: 'Add a new client' }).click();
  await page.getByLabel('Name').fill('Puspa Tertunda');
  await page.getByLabel('Phone number').fill(number);
  await page.getByLabel('Service', { exact: true }).selectOption({ label: 'Haircut' });
  await page.getByText('Morning', { exact: true }).click();
  await page.getByText('10:00', { exact: true }).click();
  await page.getByLabel('Price and cancellation terms were explained and accepted').click();
  await context.setOffline(true);
  await expect(page.getByText('You are offline. Changes cannot be saved yet.')).toBeVisible();
  await checkPage(page);
  await context.setOffline(false);
  await expect(page.getByText('You are offline. Changes cannot be saved yet.')).toBeHidden();
  await expect(page.getByLabel('Name')).toHaveValue('Puspa Tertunda');
  await keepsPrivate(page, 'Puspa', number.slice(-6));
  const sent = await loseAnswers(page, /\/visits$/, 1);
  await page.getByRole('button', { name: 'Book the visit' }).click();
  await expect(page.getByRole('heading', { name: 'Puspa Tertunda is booked' })).toBeVisible();
  expect(new Set(sent.keys).size).toBe(1);
  const from = Date.parse(`${day(14)}T00:00:00+07:00`) / 1000;
  const { visits } = await (await member('desk')).get(`${outlet()}/calendar?from=${from}&to=${from + 86_400}`);
  expect(visits.filter((x: { client: string | null }) => x.client === 'Puspa Tertunda')).toHaveLength(1);
});
