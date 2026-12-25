import type { Page } from '@playwright/test';
import { bookVisit, colleague, enter } from './care-scene.ts';
import { at, book, member, outlet, phone } from './desk-scene.ts';
import { as, BASE, salon } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { client } from './relations-scene.ts';
import { Visitor } from './salon.ts';

const shots = process.env.LIMITS_SHOTS;
/** The same screen on a phone and on a desktop, light and dark. */
async function everyLook(page: Page, name: string) {
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await checkPage(page);
      if (shots) await page.screenshot({ path: `${shots}/${name}-${width}-${colorScheme}.png` });
    }
  }
}
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
/** Someone who only ever dealt with the other outlet. */
async function clientOfUbud(name: string): Promise<string> {
  const number = phone();
  const guest = await new Visitor(BASE).open();
  await guest.post('/v1/waitlist', {
    branchId: salon().second,
    selections: [{ serviceId: salon().service.cut, optionIds: [], staffId: null }],
    dateFrom: inDays(3),
    dateTo: inDays(5),
    contact: { name, phone: number, email: '', preference: 'whatsapp' },
    contactOk: true,
  });
  return number;
}

test.describe('at the desk', () => {
  test.use(as('desk'));

  test('a client of another outlet is found by their full number only, and choosing them is recorded', async ({ page }) => {
    test.setTimeout(90_000);
    const number = await clientOfUbud('Wayan Ubudiah');
    await page.goto('/team/calendar/new');
    await page.getByLabel('Search for a client').fill('Wayan Ubudiah');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('button', { name: /Wayan Ubudiah/ })).toHaveCount(0);
    await page.getByLabel('Search for a client').fill(number);
    await page.keyboard.press('Enter');
    const found = page.getByRole('button', { name: /Wayan Ubudiah/ });
    await expect(found).toContainText('Client of another outlet. Choosing them is recorded with your name.');
    await everyLook(page, 'other-outlet');
    await found.click();
    await expect(page.getByRole('button', { name: 'Change client' })).toBeVisible();
    await expect(page.getByText('Wayan Ubudiah').first()).toBeVisible();
    // From now on this outlet knows them, also at the till.
    const desk = await member('desk');
    await expect.poll(async () => (await desk.post(`${outlet()}/till/clients`, { search: 'Wayan Ubudiah' })).clients.length).toBe(1);
  });

  test('the till finds a client of another outlet the same way', async ({ page }) => {
    const number = await clientOfUbud('Made Kasir');
    const desk = await member('desk');
    const { id } = await desk.post(`${outlet()}/sales`, { visitId: null });
    await page.goto(`/team/till/${id}`);
    await page
      .getByRole('button', { name: /client/i })
      .first()
      .click();
    const sheet = page.getByRole('dialog');
    await sheet.getByRole('searchbox').fill(number);
    await page.keyboard.press('Enter');
    const found = sheet.getByRole('button', { name: /Made Kasir/ });
    await expect(found).toContainText('Client of another outlet.');
    await checkPage(page);
    await found.click();
    await expect(page.getByRole('heading', { level: 1, name: 'Made Kasir' })).toBeVisible();
  });

  test('a late cancellation by the salon waits for a manager, who sees it and decides', async ({ page, browser }) => {
    test.setTimeout(120_000);
    const who = await colleague('Laras Pagi');
    const v = await bookVisit('cut', who.staffId, 'Putri Terlambat', 180);
    await page.goto('/team/calendar');
    await page.getByRole('button', { name: 'Find', exact: true }).click();
    await page.getByLabel('Find a visit or client').fill(v.code);
    await page.keyboard.press('Enter');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /Putri Terlambat/ })
      .click();
    const drawer = page.getByRole('dialog', { name: 'Putri Terlambat' });
    await drawer.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Cancel visit' }).click();
    const dialog = page.getByRole('dialog', { name: 'Cancel visit' });
    await dialog.getByRole('radio', { name: /The salon/ }).click();
    await expect(dialog.getByText(/A manager decides about the cancellation fee of Rp\s?90[.,]000/)).toBeVisible();
    await dialog.getByLabel(/Note/).fill('Laras sakit');
    await everyLook(page, 'cancel-salon');
    await dialog.getByRole('button', { name: 'Cancel visit' }).click();
    await expect(page.getByText('Visit cancelled. A manager decides about the fee.')).toBeVisible();
    await page.goto('/team/deposits');
    await expect(page.getByText('A manager decides whether the client owes the fee.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Waive the fee' })).toHaveCount(0);

    const boss = await (await browser.newContext(as('manager'))).newPage();
    await boss.goto('/team/overview');
    await boss.getByRole('link', { name: /cancellation fees? to decide/ }).click();
    const row = boss.getByRole('listitem').filter({ hasText: 'Putri Terlambat' });
    await expect(row).toContainText('Laras sakit');
    await everyLook(boss, 'waivers');
    await row.getByRole('button', { name: 'Waive the fee' }).click();
    const sheet = boss.getByRole('dialog', { name: 'Waive the fee' });
    await sheet.getByLabel('Reason').fill('Kami yang membatalkan');
    await everyLook(boss, 'waive');
    await sheet.getByRole('button', { name: 'Waive the fee' }).click();
    await expect(row).toHaveCount(0);
    const seen = await (await member('desk')).get(`${outlet()}/visits/${v.id}`);
    expect(seen.history.map((h: { kind: string }) => h.kind)).toContain('fee_waived');
    await boss.context().close();
  });

  test('a colleague’s page says that they have an account, not with which address', async ({ page }) => {
    const desk = await member('desk');
    const { people } = await desk.get(`${outlet()}/team`);
    const colleague = people.find((p: { linked: boolean }) => p.linked);
    await page.goto(`/team/people/${colleague.id}`);
    await expect(page.getByText('Has an account')).toBeVisible();
    await expect(page.getByText('@example.test')).toHaveCount(0);
    await everyLook(page, 'colleague');
  });
});

test.describe('a manager of one of two outlets', () => {
  test.use(as('manager'));

  test('reads what other outlets sell too, and still decides for their own', async ({ page }) => {
    await page.goto(`/team/services/${salon().service.brows}`);
    await expect(page.getByText(/^Other outlets sell this service too/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Check and publish' })).toHaveCount(0);
    await expect(page.getByLabel('Category')).toBeDisabled();
    await everyLook(page, 'service-shared');
    await page.getByLabel('Kemang').click();
    await page.getByRole('button', { name: 'Save where it is offered' }).click();
    const owner = await member('owner');
    const sold = async () => (await owner.get('/v1/catalog/manage')).services.find((s: { id: string }) => s.id === salon().service.brows).branchIds;
    await expect.poll(sold).toEqual([salon().second]);
    await owner.call('PATCH', `/v1/services/${salon().service.brows}`, { branchIds: [salon().branch, salon().second] });
  });

  test('sees memberships without the buttons that would change them everywhere', async ({ page }) => {
    const owner = await member('owner');
    await owner.post('/v1/plans', {
      kind: 'membership',
      nameId: 'Anggota Semua Cabang',
      nameEn: 'Everywhere member',
      price: 300_000,
      periodDays: 30,
      serviceDiscountBps: 1000,
      termsId: 'Syarat.',
      termsEn: 'Terms.',
    });
    await page.goto('/team/plans');
    await expect(page.getByText(/^Memberships count in every outlet/)).toBeVisible();
    await expect(page.getByText('Everywhere member')).toBeVisible();
    await expect(page.getByRole('button', { name: 'New membership' })).toHaveCount(0);
    await expect(page.getByRole('listitem').filter({ hasText: 'Everywhere member' }).getByRole('button')).toHaveCount(0);
    await everyLook(page, 'plans');
  });
});

test('the owner of all outlets keeps every button', async ({ browser }) => {
  const page = await (await browser.newContext(as('owner'))).newPage();
  await page.goto('/team/plans');
  await expect(page.getByRole('button', { name: 'New membership' })).toBeVisible();
  await page.goto(`/team/services/${salon().service.brows}`);
  await expect(page.getByText(/^Other outlets sell this service too/)).toHaveCount(0);
  await expect(page.getByLabel('Category')).toBeEnabled();
  await page.context().close();
});

test('a client reads their group and repeat bookings in their own data, without the names of others', async ({ page }) => {
  test.setTimeout(90_000);
  const desk = await member('desk');
  const v = await book('Sari Data', at(41, '09:00'), 'cut', 'mira');
  await enter(page, await client('Sari Data', v));
  const { clients } = await desk.post(`${outlet()}/desk/find`, { q: 'Sari Data' });
  const known = { clientId: clients[0].id, contact: null };
  const selections = [{ serviceId: salon().service.cut, optionIds: [], staffId: null }];
  await desk.post(`${outlet()}/parties`, {
    name: 'Arisan Rahasia',
    payer: 0,
    allowPartial: false,
    termsExplained: true,
    members: [
      { selections, start: at(42, '09:00'), ...known },
      { selections, start: at(42, '13:00'), clientId: null, contact: { name: 'Tamu Kedua', phone: phone(), email: '', preference: 'whatsapp' } },
    ],
  });
  await desk.post(`${outlet()}/series`, {
    selections,
    everyDays: 28,
    occurrences: [at(43, '09:00'), at(71, '09:00')].map((start, i) => ({ index: i, start })),
    termsExplained: true,
    ...known,
  });
  await page.goto('/privacy');
  await page.getByRole('button', { name: 'Show my data' }).click();
  await page.getByText(/^Visits as a group \(1\)$/).click();
  await expect(page.getByText('You pay')).toBeVisible();
  await page.getByText(/^Repeat bookings \(1\)$/).click();
  await expect(page.getByText('Days between visits')).toBeVisible();
  await expect(page.getByText(/Arisan Rahasia|Tamu Kedua/)).toHaveCount(0);
  await everyLook(page, 'my-data');
});
