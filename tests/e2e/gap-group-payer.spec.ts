import { colleague, finishVisit, outlet, person, soon, startVisit } from './care-scene.ts';
import { as, salon } from './env.ts';
import { ensureDrawer } from './finance-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use(as('desk'));

test('TBL-040 the till names who pays for a group, from the list to the paid bill', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await ensureDrawer();
  const [one, two] = [await colleague('Payu Rombongan'), await colleague('Wayan Rombongan')];
  const desk = await person('desk');
  // Names of their own, so that a repeated run does not find the guests of the run before.
  const run = String(Date.now()).slice(-6);
  const [payer, guest] = [`Ratna Pembayar ${run}`, `Wulan Tamu ${run}`];
  const guests = [payer, guest];
  const made = await desk.post(`${outlet()}/parties`, {
    name: 'Pesta Ratna',
    members: [one, two].map((c, i) => ({
      selections: [{ serviceId: salon().service.cut, optionIds: [], staffId: c.staffId }],
      start: soon(),
      contact: { name: guests[i], phone: `+62 812 ${String(Date.now() + i).slice(-8)}`, email: '', preference: 'whatsapp' },
    })),
    payer: 0,
    allowPartial: false,
    termsExplained: true,
  });
  await startVisit(two.api, made.visits[1]);
  await finishVisit(two.api, made.visits[1]);

  const paidBy = page.getByText(`Group visit, paid by ${payer}`);
  await page.goto('/team/till');
  const row = page.getByRole('listitem').filter({ hasText: guest });
  await expect(row).toContainText(`Group visit, paid by ${payer}`);
  await checkPage(page);
  await row.getByRole('button', { name: 'Check out' }).click();
  await expect(page.getByRole('heading', { level: 1, name: guest })).toBeVisible();
  await expect(paidBy).toBeVisible();
  await checkPage(page);
  await page.locator('[data-dock]').getByRole('button', { name: 'Issue the bill' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Issue the bill' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^INV-/);
  await expect(paidBy).toBeVisible();
  await checkPage(page);
  await page.getByRole('button', { name: 'Cash', exact: true }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Cash received').fill('1000000');
  await sheet.getByRole('button', { name: 'Take cash' }).click();
  await expect(page.getByText('Paid', { exact: true }).first()).toBeVisible();
  await expect(paidBy).toBeVisible();
  // The paper the guest takes home does not name the person who paid for them.
  await page.getByRole('link', { name: 'Receipt' }).click();
  await expect(page.getByText(/^INV-/).first()).toBeVisible();
  await expect(page.getByText(payer)).toHaveCount(0);

  await page.goto('/team/till');
  await page.evaluate(() => localStorage.setItem('tbl.locale', 'id'));
  await page.reload();
  await expect(page.getByRole('listitem').filter({ hasText: guest })).toContainText(`Kunjungan rombongan, dibayar oleh ${payer}`);
  await checkPage(page);
});
