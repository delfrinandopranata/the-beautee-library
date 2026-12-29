import type { Page } from '@playwright/test';
import { bookVisit, colleague, enter } from './care-scene.ts';
import { at, book, member, outlet } from './desk-scene.ts';
import { as } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { day, api as prepared } from './ops-helpers.ts';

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

test.describe('settings', () => {
  test.use(as('owner'));

  test('shorter hours and a nearer last date say how many visits end up outside before anything is saved', async ({ page }) => {
    test.setTimeout(90_000);
    const owner = await member('owner');
    const v = await book('Nadia Jauh', at(58, '23:00'), 'cut', 'rani');
    const weekday = new Date(at(58, '12:00') * 1000).getUTCDay();

    // Hours: asked, declined, and nothing changed.
    await page.goto('/team/outlet?tab=hours');
    await page
      .getByLabel('Closes')
      .nth((weekday + 6) % 7)
      .fill('22:00');
    await page.getByRole('button', { name: 'Save opening hours' }).click();
    const ask = page.getByRole('alertdialog', { name: /visits? ends? up outside/ });
    await expect(ask).toBeVisible();
    await everyLook(page, 'hours-ask');
    await ask.getByRole('button', { name: 'Back' }).click();
    await page.reload();
    await expect(page.getByLabel('Closes').nth((weekday + 6) % 7)).not.toHaveValue('22:00');

    // The last date: accepted, and the visit is on the decision list.
    await page.goto('/team/outlet?tab=booking');
    const horizon = page.getByLabel('How far ahead');
    const usual = await horizon.inputValue();
    try {
      await horizon.fill('57');
      await page.getByRole('button', { name: 'Save settings' }).click();
      await ask.getByRole('button', { name: 'Save anyway' }).click();
      await expect(page.getByRole('link', { name: new RegExp(v.code) })).toBeInViewport();
      await expect(horizon).toHaveValue('57');
      await everyLook(page, 'horizon-saved');
      await page.goto('/team/calendar');
      await page.getByRole('button', { name: 'See the list' }).click();
      await expect(page.getByRole('dialog').getByText('Further ahead than people can now book').first()).toBeVisible();
      await everyLook(page, 'decisions');
    } finally {
      await page.goto('/team/outlet?tab=booking');
      await horizon.fill(usual);
      await page.getByRole('button', { name: 'Save settings' }).click();
      await expect(page.getByText('Saved').first()).toBeVisible();
    }
    // With the old limit back there is nothing left to decide.
    const { items } = await owner.get(`${outlet()}/interventions`);
    expect(items.filter((i: { code: string }) => i.code === v.code)).toEqual([]);
  });
});

test('a hand-over lists colleagues on shift first and says who is not', async ({ page }) => {
  test.setTimeout(90_000);
  const me = await colleague('Ambar Sari');
  const off = await colleague('Aaliyah Libur');
  const owner = await member('owner');
  for (const n of [0, 1]) await owner.post(`${outlet()}/team/${off.staffId}/exceptions`, { date: day(n), entries: [{ kind: 'off', starts: 0, ends: 1440 }] });
  const v = await bookVisit('cut', me.staffId, 'Citra Lestari', 60);
  await enter(page, me.api);
  await page.goto(`/team/care/${v.id}`);
  await page.getByRole('button', { name: 'Hand over' }).click();
  const sheet = page.getByRole('dialog');
  const choice = sheet.getByRole('radio', { name: /Aaliyah Libur/ });
  await expect(sheet.getByText('Their shift does not cover this service').first()).toBeVisible();
  // First by name, yet below everyone who is working.
  await expect(sheet.getByRole('radio').first()).not.toHaveAccessibleName(/Aaliyah/);
  await choice.scrollIntoViewIfNeeded();
  await choice.click();
  await expect(sheet.getByRole('button', { name: 'Hand over' })).toBeEnabled();
  await everyLook(page, 'handoff');
});

test('a delivery without a price is saved as unknown, not as free', async ({ browser }) => {
  const stamp = Date.now().toString(36).toUpperCase();
  const stock = await prepared('stock');
  const manager = await prepared('manager');
  const supplier = (await stock.post('/v1/stock/suppliers', { name: `Toko ${stamp}`, contact: '', terms: '' })).id;
  const product = { sku: `LM-${stamp}`, barcode: '', name: `Masker ${stamp}`, kind: 'backbar', baseUnit: 'ml', packSize: 100, price: null };
  const productId = (await stock.post('/v1/stock/products', product)).id;
  const { id } = await stock.post(`${outlet()}/stock/orders`, { supplierId: supplier, expectedOn: null, lines: [{ productId, qty: 500, cost: 90_000 }] });
  const order = await manager.get(`${outlet()}/stock/orders/${id}`);
  await manager.post(`${outlet()}/stock/orders/${id}/approve`, { version: order.version });
  const page = await (await browser.newContext(as('stock'))).newPage();
  await page.goto(`/team/purchases/${id}`);
  await page.getByRole('button', { name: 'Record a delivery' }).click();
  const box = page.getByRole('dialog');
  await box.getByLabel('Delivery note number').fill(`SJ-${stamp}`);
  await box.getByLabel(/What arrived: full packs/).fill('5');
  await box.getByLabel('Lot number').fill('LOT-1');
  await box.getByLabel('Cost').fill('');
  await expect(box.getByText('Leave empty if you do not know it.')).toBeVisible();
  await everyLook(page, 'receive');
  await box.getByRole('button', { name: 'Save what arrived' }).click();
  await expect(page.getByText(/no cost entered/).first()).toBeVisible();
  await expect(page.getByText(/^Rp\s?0$/)).toHaveCount(0);
  await everyLook(page, 'received');
  // A page of the team locks itself after five minutes without a touch, and with it everyone who shares this sign-in.
  await page.context().close();
});

test.describe('by hand', () => {
  test.use(as('manager'));
  test('the list says when quiet hours are on', async ({ page }) => {
    // The clock decides whether quiet hours are on, so the answer is set here. The API side is in limits-sending.test.ts.
    const item = { id: 'x', kind: 'birthday', clientId: 'x', name: 'Maya', phone: '+628120000000', email: '', contact: 'whatsapp', readyAt: at(0, '08:00'), text: 'Hai' };
    await page.route('**/outreach/by-hand?*', (r) => r.fulfill({ json: { quietUntil: at(1, '08:00'), items: [item] } }));
    await page.goto('/team/follow-up');
    await expect(page.getByText(/Quiet hours are on until 08[:.]00/)).toBeVisible();
    await everyLook(page, 'by-hand');
  });
});
