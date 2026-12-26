import type { Page } from '@playwright/test';
import { as } from './env.ts';
import { bill, type Colleague, colleague, ensureDrawer, outlet, pay, person, product, retail, today } from './finance-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';

let serum: string;
test.beforeAll(async () => {
  serum = await retail('Serum Batas', 50_000, 40);
  await ensureDrawer();
});

/** The salon of these tests works in rupiah, so only the answers tell the screens that this one uses ringgit. */
async function inRinggit(page: Page, saleId: string, change: (sale: any) => void) {
  await page.route('**/v1/session', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), currency: 'MYR' } });
  });
  await page.route(`**/sales/${saleId}`, async (route) => {
    const response = await route.fetch();
    const sale = await response.json();
    change(sale);
    await route.fulfill({ response, json: sale });
  });
}
async function everyWay(page: Page) {
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 860 });
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await checkPage(page);
    }
  }
}
const refundAll = async (saleId: string) => {
  const desk = await person('desk');
  const r = await desk.get(`${outlet()}/sales/${saleId}/refundable`);
  const amount = r.payments[0].refundable;
  const asked = await desk.post(`${outlet()}/sales/${saleId}/refunds`, {
    lines: [{ lineId: r.lines[0].id, amount }],
    tip: 0,
    restock: [],
    parts: [{ tenderId: r.payments[0].id, amount }],
    reason: 'Batal',
  });
  await (await person('manager')).post(`${outlet()}/refunds/${asked.ids[0]}/decide`, { approve: true });
};

test.describe('at the till', () => {
  test.slow();
  test.use(as('desk'));

  test('cash in ringgit is rounded to 5 sen on the payment screen and the receipt', async ({ page }) => {
    const b = await bill([product(serum)]);
    await inRinggit(page, b.id, (s) => {
      Object.assign(s.totals, { subtotal: 1003, total: 1003, due: 1003, tax: 0, serviceCharge: 0 });
    });
    await page.goto(`/team/till/${b.id}`);
    await page.getByRole('button', { name: 'Cash', exact: true }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByText('Take RM10.05 in cash. Cash is rounded to the nearest 5 sen.')).toBeVisible();
    await sheet.getByLabel('Cash received').fill('20');
    await expect(sheet.getByText('Change RM9.95')).toBeVisible();
    await everyWay(page);
    await sheet.getByLabel('Amount paid this way').fill('5.01');
    await expect(sheet.getByText('Cash is counted in steps of 5 sen.')).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Take cash' })).toBeDisabled();

    await page.unrouteAll({ behavior: 'wait' });
    await pay(b.id, 'cash');
    await inRinggit(page, b.id, (s) => {
      Object.assign(s.totals, { subtotal: 1003, total: 1003, paid: 1003, due: 0 });
      Object.assign(s.payments[0], { amount: 1003, rounding: 2, given: 2000, change: 995 });
    });
    await page.goto(`/team/till/${b.id}/receipt`);
    const paper = page.getByRole('main');
    await expect(paper).toContainText('Cash rounding');
    await expect(paper).toContainText('RM0.02');
    await expect(paper).toContainText('RM9.95');
    await everyWay(page);
  });

  test('a late payment for a settled bill is held and can be given back', async ({ page }) => {
    const b = await bill([product(serum)]);
    const desk = await person('desk');
    const { version } = await desk.get(`${outlet()}/sales/${b.id}`);
    await desk.post(`${outlet()}/sales/${b.id}/tenders`, { method: 'transfer', amount: b.due, version });
    await pay(b.id, 'cash');
    await page.goto(`/team/till/${b.id}`);
    await page.getByRole('listitem').filter({ hasText: 'Transfer' }).getByRole('button', { name: 'Record a late payment' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByRole('textbox').last().fill(`LATE${Date.now()}`);
    await sheet.getByRole('checkbox').check();
    await everyWay(page);
    await sheet.getByRole('button', { name: 'Hold it to give back' }).click();
    await expect(sheet).toBeHidden();
    await expect(page.getByText('Not counted for this bill')).toBeVisible();
    await everyWay(page);
    await page.goto('/team/deposits');
    const row = page.getByRole('listitem').filter({ hasText: b.number });
    await expect(row).toContainText('Late payment for');
    await expect(row.getByRole('button', { name: 'Move to a visit' })).toHaveCount(0);
    await everyWay(page);
    await row.getByRole('button', { name: 'Give back' }).click();
    await page.getByLabel('Reason').fill('Paid twice');
    await page.getByRole('dialog').getByRole('button').last().click();
    await expect(row).toHaveCount(0);
  });

  test('a part paid bill offers to write off the rest, and to void it once the money went back', async ({ page }) => {
    const b = await bill([product(serum)]);
    await pay(b.id, 'cash', undefined, 20_000);
    await page.goto(`/team/till/${b.id}`);
    await expect(page.getByText('To void this bill, first refund everything that was paid.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Void the bill' })).toHaveCount(0);
    await everyWay(page);
    await refundAll(b.id);
    await page.reload();
    await page.getByRole('button', { name: 'Void the bill' }).click();
    await page.getByLabel('Reason').fill('Client left');
    await page.getByRole('dialog').getByRole('button', { name: 'Request void' }).click();
    await expect(page.getByText('Waiting to be voided')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Approve void' })).toHaveCount(0);
  });
});

test.describe('the second person', () => {
  test.slow();
  test.use(as('manager'));

  test('approves a write-off, and the bill says so', async ({ page }) => {
    const b = await bill([product(serum)]);
    await pay(b.id, 'cash', undefined, 20_000);
    const desk = await person('desk');
    const { version } = await desk.get(`${outlet()}/sales/${b.id}`);
    await desk.post(`${outlet()}/sales/${b.id}/void-request`, { version, reason: 'Client moved away', as: 'write_off' });
    await page.goto(`/team/till/${b.id}`);
    await expect(page.getByText('Waiting to be written off')).toBeVisible();
    await everyWay(page);
    await page.getByRole('button', { name: 'Approve write-off' }).click();
    await expect(page.getByRole('main')).toContainText('−Rp30.000');
    await expect(page.getByText('Client moved away')).toBeVisible();
    await everyWay(page);
    await page.goto('/team/till');
    await expect(page.getByRole('listitem').filter({ hasText: b.number })).toContainText('Rest written off');
  });
});

test.describe('the books', () => {
  test.slow();
  test.use(as('owner'));
  let who: Colleague;

  test('a journal and a change to one’s own earnings wait for a second person', async ({ page }) => {
    who = await colleague('Ayu Batas');
    const finance = await person('finance');
    const memo = `Rent of the annex ${Date.now()}`;
    const entries = [
      { account: '6000', debit: 12_345, credit: 0 },
      { account: '1010', debit: 0, credit: 12_345 },
    ];
    await finance.post(`${outlet()}/journals`, { date: today(), memo, entries });
    await page.goto('/team/ledger');
    const row = page.getByRole('listitem').filter({ hasText: memo });
    await expect(row).toContainText('Requested by');
    await everyWay(page);
    await row.getByRole('button', { name: 'Approve' }).click();
    await page.getByRole('dialog').or(page.getByRole('alertdialog')).getByRole('button', { name: 'Approve' }).click();
    await expect(row).toHaveCount(0);
    await page.getByRole('tab', { name: 'Journals' }).click();
    await expect(page.getByRole('listitem').filter({ hasText: memo })).toContainText('approved by');
    await everyWay(page);

    await page.route('**/v1/**/payouts?*', async (route) => {
      const response = await route.fetch();
      const json = await response.json();
      const request = { id: 'adj_sample', date: today(), amount: -25_000, staff: 'Ayu Batas', note: 'Correction', requestedBy: 'Finance', mine: false, entries: [] };
      await route.fulfill({ response, json: { ...json, me: who.staffId, requests: [request] } });
    });
    await page.goto('/team/payouts');
    await expect(page.getByRole('listitem').filter({ hasText: 'Adjustment for Ayu Batas' })).toContainText('−Rp25.000');
    await everyWay(page);
    await page.getByRole('button', { name: 'Adjust', exact: true }).click();
    await page.getByRole('dialog').getByLabel('Person').selectOption(who.staffId);
    await expect(page.getByText('another person has to approve this first')).toBeVisible();
    await everyWay(page);
  });
});
