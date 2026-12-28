import type { Page } from '@playwright/test';
import { as } from './env.ts';
import { bill, type Colleague, colleague, doneVisit, ensureDrawer, outlet, pay, person, product, retail } from './finance-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';

/** The salon of these tests already took rupiah, so only the session tells the screens that it uses ringgit. */
async function inRinggit(page: Page) {
  await page.route('**/v1/session', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), currency: 'MYR' } });
  });
}

test.describe('in ringgit', () => {
  test.use(as('finance'));

  test('TBL-069: the ledger writes sen behind a point, never a hundred times too much', async ({ page }) => {
    const b = await bill([product(await retail('Sen', 1_234_567))]);
    await pay(b.id, 'transfer');
    await inRinggit(page);
    await page.goto('/team/ledger');
    await page.getByRole('tab', { name: 'Journals' }).click();
    const entry = page.getByRole('main').getByText('12,345.67', { exact: true });
    await expect(entry.first()).toBeVisible();
    await expect(page.getByText('1,234,567')).toHaveCount(0);
    await checkPage(page);
  });

  test('TBL-078: payouts write sen, and leave out who still owes after a refund', async ({ page }) => {
    await inRinggit(page);
    const row = { commission: 12_345, adjustments: 0, tips: 550, total: 12_895, minutes: 90 };
    await page.route('**/v1/**/payouts/pay_sample', (route) =>
      route.fulfill({
        json: {
          id: 'pay_sample',
          dateFrom: '2026-01-01',
          dateTo: '2026-01-31',
          state: 'open',
          statements: [
            { ...row, staffId: 'a', staff: 'Rani' },
            { staffId: 'b', staff: 'Sinta', commission: 0, adjustments: -2050, tips: 0, total: -2050, minutes: null, carried: true },
          ],
        },
      }),
    );
    await page.goto('/team/payouts/pay_sample');
    await expect(page.getByRole('row', { name: /Rani/ })).toContainText('123.45');
    await expect(page.getByRole('row', { name: /Rani/ })).toContainText('128.95');
    await expect(page.getByRole('row', { name: /Sinta/ })).toContainText('−20.50');
    await expect(page.getByRole('row', { name: /^Total/ })).toContainText('RM128.95');
    await expect(page.getByRole('main')).toContainText('RM20.50');
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 860 });
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        await checkPage(page);
      }
    }
  });
});

test.describe('at the drawer', () => {
  test.use(as('desk'));
  let who: Colleague;

  test('TBL-066: a tip handed over in cash names the person and leaves their payout', async ({ page }) => {
    who = await colleague('Dewi Tip');
    await ensureDrawer();
    const v = await doneVisit(who, 'Tamu Tip');
    const b = await bill([], { visitId: v.id, tips: [{ staffId: who.staffId, amount: 15_000 }] });
    await pay(b.id, 'cash');
    await page.goto('/team/drawer');
    await page.getByRole('button', { name: 'Cash out' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByLabel('Amount').fill('15000');
    await sheet.getByLabel('Reason').fill('Tip tunai');
    await sheet.getByLabel('What it is for').selectOption('2200');
    const save = sheet.getByRole('button', { name: 'Record cash out' });
    await save.click();
    await expect(sheet.getByLabel('Who receives the tip')).toBeFocused();
    await sheet.getByLabel('Who receives the tip').selectOption(who.staffId);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 860 });
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        await checkPage(page);
      }
    }
    await save.click();
    await expect(sheet).toBeHidden();
    await expect(page.getByRole('list', { name: 'Cash in and out' })).toContainText('Tip tunai');
    const { open } = await (await person('finance')).get(`${outlet()}/payouts`);
    expect(open.find((x: { staffId: string }) => x.staffId === who.staffId).tips).toBe(0);
  });
});
