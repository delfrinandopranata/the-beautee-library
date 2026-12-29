import {
  arriveVisit,
  ask,
  bookVisit,
  type Colleague,
  checkScreen,
  colleague,
  enter,
  finishVisit,
  inTheMorning,
  morningForAll,
  morningOver,
  outlet,
  ownService,
  person,
  publishForm,
  soon,
  startVisit,
  work,
} from './care-scene.ts';
import { expect, test } from './fixtures.ts';

test.describe.configure({ mode: 'serial' });
let me: Colleague;
test.beforeAll(async () => {
  me = (await morningForAll('Puspa Wening')).me;
});
test.afterAll(morningOver);
test.beforeEach(({ page }) => enter(page, me.api));

test('TBL-051 later visits show place, request, hand-over note and clean-up time', async ({ page }) => {
  await inTheMorning('Puspa Pagi', async ({ me, service }) => {
    await enter(page, me.api);
    const now = await bookVisit('cut', me.staffId, 'Anggun Pertama');
    const helper = await colleague('Rina Bantu');
    const desk = await person('desk');
    const booked = await desk.post(`${outlet()}/visits`, {
      selections: [{ serviceId: service.cut, optionIds: [], staffId: helper.staffId }],
      start: soon(120),
      contact: { name: 'Bunga Kedua', phone: '+62 812 1111 2222', email: '', preference: 'whatsapp' },
      source: 'reception',
      termsExplained: true,
      note: 'Tanpa pengering rambut',
    });
    const later = { id: booked.visitId, code: booked.code, token: booked.token };
    const { items } = await work(helper.api, later);
    await helper.api.post(`${outlet()}/care/visits/${later.id}/handoff`, { itemId: items[0].id, fromStaffId: helper.staffId, toStaffId: me.staffId, note: 'Poni sudah dibahas' });
    await page.goto('/team/my-day');
    const row = page.getByRole('listitem').filter({ hasText: 'Bunga Kedua' });
    await expect(row).toContainText('The client asked: Tanpa pengering rambut');
    await expect(row).toContainText('Note from Rina Bantu: Poni sudah dibahas');
    await expect(row).toContainText(/Clean-up time \d\d[.:]\d\d–\d\d[.:]\d\d/);
    await expect(row).toContainText(/Kursi|Chair/);
    await checkScreen(page);
    await page.setViewportSize({ width: 320, height: 700 });
    await checkScreen(page);
    for (const v of [now, later])
      await desk.post(`${outlet()}/visits/${v.id}/close`, { reason: 'salon', exempt: false, note: '', version: (await desk.get(`${outlet()}/visits/${v.id}`)).version });
  });
});

test('TBL-058 the client sees the extra material before agreeing, and it is planned afterwards', async ({ page, browser }) => {
  const owner = await person('owner');
  const name = `Serum ${Date.now()}`;
  const product = await owner.post('/v1/stock/products', { sku: `SRM-${Date.now()}`, barcode: '', name, kind: 'backbar', baseUnit: 'ml', packSize: 100, price: null });
  const v = await bookVisit('cut', me.staffId, 'Dahlia Tebal');
  await startVisit(me.api, v);
  await page.goto(`/team/care/${v.id}`);
  await page.getByRole('button', { name: 'Offer an extra' }).click();
  await page.getByRole('radio', { name: 'Final price' }).click();
  await page.getByLabel('Choose a product').selectOption({ label: name });
  const send = page.getByRole('button', { name: 'Send offer' });
  await page.getByLabel('Explanation for the client').fill('Rambut lebih tebal');
  // Sending it without the amount says so at the field, and nothing goes to the client.
  await send.click();
  const much = page.getByLabel(`Amount of ${name}`);
  await expect(much).toBeFocused();
  await expect(much).toHaveAccessibleDescription('Fill this in.');
  await checkScreen(page);
  await much.fill('30');
  await checkScreen(page);
  await send.click();
  await expect(page.getByText(`Extra material: ${name} 30 ml`)).toBeVisible();

  const context = await browser.newContext({ viewport: { width: 320, height: 700 } });
  const phone = await context.newPage();
  await phone.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  await phone.goto(`/visit#${v.token}`);
  await expect(phone.getByText(`Extra material: ${name} 30 ml`)).toBeVisible();
  await checkScreen(phone);
  await phone.getByRole('button', { name: 'Agree', exact: true }).click();
  await expect(phone.getByText('Agreed')).toBeVisible();
  await context.close();
  const sheet = await me.api.get(`${outlet()}/usage/${v.id}`);
  expect(sheet.items[0].lines.filter((l: { productId: string }) => l.productId === product.id)).toMatchObject([{ expected: 30 }]);
  await finishVisit(me.api, v);
});

test('TBL-047 the arrivals list shows forms that would stop the start, and check-in keeps how the client was verified', async ({ page }) => {
  const service = await ownService(me, 'Brow care', 20);
  await publishForm('gap-lash', 'Tanya alis', 'Brow questions', [ask('sensitive', 'Kulit sensitif?', 'Sensitive skin?')], [service]);
  const v = await bookVisit(service, me.staffId, 'Cempaka Alis', 15);
  await enter(page, await person('desk'));
  await page.goto('/team/arrivals');
  await page.getByLabel('Find a name or booking code').fill(v.code);
  const row = page.getByRole('listitem').filter({ hasText: 'Cempaka Alis' });
  await expect(row).toContainText('Forms still to fill in');
  await checkScreen(page);
  await row.getByRole('button', { name: 'Check in' }).click();
  await page.keyboard.press('Escape');
  await expect(row.getByRole('button', { name: 'Check in' })).toBeFocused();
  await row.getByRole('button', { name: 'Check in' }).press('Enter');
  await page.getByRole('button', { name: 'Phone number', exact: true }).click();
  await expect(row).toContainText('Arrived');
  await row.getByRole('button').first().click();
  const drawer = page.getByRole('dialog', { name: 'Cempaka Alis' });
  await drawer.getByText('History').click();
  await expect(drawer.getByText('Verified by phone number')).toBeVisible();
  await checkScreen(page);
  // A repeated check-in through another device changes nothing.
  await arriveVisit(v);
  expect((await work(me.api, v)).state).toBe('arrived');
});
