import { finishVisit, soon, startVisit } from './care-scene.ts';
import { as, salon } from './env.ts';
import { bill, type Colleague, colleague, doneVisit, ensureDrawer, enter, heldBooking, outlet, ownDrawer, pay, person, product, retail } from './finance-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';

const phone = { width: 390, height: 844 };
let who: Colleague;
test.beforeAll(async () => {
  who = await colleague('Gita Kasir');
});

test.describe('reception at the till', () => {
  test.use(as('desk'));

  test('TBL-061: the guest at the desk is found by name or code in a long list', async ({ page }) => {
    await page.setViewportSize(phone);
    const desk = await person('desk');
    // Sales that were begun make the list long, also when this test runs alone.
    for (let n = 0; n < 9; n++) await desk.post(`${outlet()}/sales`, { visitId: null });
    const visit = await doneVisit(who, 'Wulan Dicari');
    await page.goto('/team/till');
    const find = page.getByRole('searchbox', { name: 'Search by name or code' });
    const rows = page.getByRole('main').getByRole('listitem');
    await find.fill('wulan DIC');
    await expect(rows).toHaveCount(1);
    await expect(rows.getByRole('button', { name: 'Check out' })).toBeVisible();
    await checkPage(page);
    await find.fill('tidak ada');
    await expect(page.getByText('No visit or bill matches.')).toBeVisible();
    await find.fill(visit.code);
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('Wulan Dicari');
  });

  test('TBL-061: a finished visit and a product are paid in cash with change on a phone', async ({ page }) => {
    await page.setViewportSize(phone);
    await ensureDrawer();
    await retail('Hair mist 100 ml', 85_000);
    await doneVisit(who, 'Sekar Till');
    await page.goto('/team/till');
    await page.getByRole('listitem').filter({ hasText: 'Sekar Till' }).getByRole('button', { name: 'Check out' }).click();
    await expect(page.getByRole('heading', { name: 'Sekar Till' })).toBeVisible();
    await checkPage(page);
    await page.getByRole('button', { name: 'Add a product' }).click();
    await page.getByRole('button', { name: /Hair mist/ }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByRole('list', { name: 'Items' })).toContainText('Hair mist 100 ml');
    await page.locator('[data-dock]').getByRole('button', { name: 'Issue the bill' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Issue the bill' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^INV-\d{4}-\d{6}$/);
    await page.getByRole('button', { name: 'Cash', exact: true }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByRole('button', { name: 'Take cash' }).click();
    await expect(sheet.getByLabel('Cash received')).toBeFocused();
    await expect(sheet.getByText('Fill this in.')).toBeVisible();
    await sheet.getByLabel('Cash received').fill('200000');
    await expect(sheet.getByText('The cash received is not enough.')).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Take cash' })).toBeDisabled();
    await sheet.getByLabel('Cash received').fill('300000');
    await expect(sheet.getByRole('status')).toHaveText('Change Rp35.000');
    await checkPage(page);
    await sheet.getByRole('button', { name: 'Take cash' }).click();
    await expect(page.getByText('Paid', { exact: true }).first()).toBeVisible();
    // The drawer is opened after the payment, so the change to give back is still in large figures.
    await expect(page.getByRole('status').filter({ hasText: 'Give Rp35.000 change' })).toBeInViewport();
    await checkPage(page);
  });

  test('TBL-063: a QRIS payment counts only after its reference is checked in the merchant record', async ({ page }) => {
    const b = await bill([product(await retail('Comb', 40_000))]);
    const used = `QR${Date.now()}`;
    const other = await bill([product(await retail('Brush', 60_000))]);
    await pay(other.id, 'qris', used);
    await page.goto(`/team/till/${b.id}`);
    await page.getByRole('button', { name: 'QRIS' }).click();
    await page.getByRole('button', { name: 'Continue to checking' }).click();
    const sheet = page.getByRole('dialog');
    const confirm = sheet.getByRole('button', { name: 'Money received' });
    await expect(sheet.getByText('A screenshot from the client is not enough.')).toBeVisible();
    await confirm.click();
    await expect(sheet.getByLabel('Transaction reference')).toBeFocused();
    await expect(sheet.getByText('Write at least 4 characters.')).toBeVisible();
    await sheet.getByLabel('Transaction reference').fill(used);
    await confirm.click();
    await expect(sheet.getByRole('checkbox')).toBeFocused();
    await expect(sheet.getByText('Tick this to continue.')).toBeVisible();
    await checkPage(page);
    await sheet.getByRole('checkbox').click();
    await checkPage(page);
    await confirm.click();
    await expect(page.getByText('This reference was already used for another payment.')).toBeVisible();
    await sheet.getByLabel('Transaction reference').fill(`${used}B`);
    await confirm.click();
    await expect(sheet).toBeHidden();
    await expect(page.getByText(`Reference ${used}B`)).toBeVisible();
  });

  test('TBL-064: the receipt prints in one colour on 58 and 80 mm paper and keeps its number', async ({ page }) => {
    const b = await bill([product(await retail('Clip', 15_000), 2)]);
    await pay(b.id, 'card');
    await page.goto(`/team/till/${b.id}/receipt`);
    const paper = page.locator('article.receipt');
    await expect(paper).toContainText(b.number);
    await checkPage(page);
    for (const width of ['58', '80']) {
      await page.getByRole('radio', { name: `${width} mm` }).click();
      // The page of a printer is as wide as its paper.
      await page.setViewportSize({ width: Math.round((Number(width) * 96) / 25.4), height: 900 });
      await page.emulateMedia({ media: 'print' });
      const box = await paper.boundingBox();
      expect(Math.abs((box?.width ?? 0) - (Number(width) * 96) / 25.4)).toBeLessThan(2);
      expect(box?.x).toBeLessThan(2);
      await expect(page.getByRole('button', { name: 'Print' })).toBeHidden();
      const colours = await paper.evaluate((el) => [...new Set([el, ...el.querySelectorAll('*')].map((x) => getComputedStyle(x).color))]);
      expect(colours).toEqual(['rgb(0, 0, 0)']);
      await page.emulateMedia({ media: 'screen' });
      await page.setViewportSize({ width: 1280, height: 860 });
    }
    // The printed page is one piece, as wide as the roll and as long as the receipt.
    await page.emulateMedia({ media: null });
    const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
    const [, wide = '', long = ''] = /MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/.exec(pdf) ?? [];
    expect(Math.abs((Number(wide) * 25.4) / 72 - 80)).toBeLessThan(1);
    expect(Number(long)).toBeLessThan(500);
    expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
    await page.reload();
    await expect(paper).toContainText(b.number);
  });

  test('TBL-062: a checked transfer confirms the waiting visit', async ({ page }) => {
    const h = await heldBooking('Maya Deposit', 3);
    await page.goto('/team/deposits');
    const row = page.getByRole('listitem').filter({ hasText: h.code });
    await expect(row).toContainText('Rp750.000');
    await checkPage(page);
    await row.getByRole('button', { name: 'Record deposit' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByLabel('Statement reference').fill(`BCA${Date.now()}`);
    await sheet.getByRole('checkbox').click();
    await checkPage(page);
    await sheet.getByRole('button', { name: 'Money received' }).click();
    await expect(row).toBeHidden();
    expect((await (await person('desk')).get(`${outlet()}/visits/${h.id}`)).state).toBe('confirmed');
  });
});

test('TBL-064: the client opens the receipt of a finished visit without staff names', async ({ browser }) => {
  const v = await doneVisit(who, 'Tari Receipt', 'brows');
  const b = await bill([], { visitId: v.id });
  await pay(b.id, 'qris');
  const context = await browser.newContext({ viewport: phone });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  await page.goto(`/visit#${v.token}`);
  await page.getByRole('link', { name: 'See receipt' }).click();
  await expect(page.locator('article.receipt')).toContainText(b.number);
  await expect(page.locator('article.receipt')).not.toContainText(/Gita|Nadia/);
  await checkPage(page);
  await context.close();
});

test('TBL-061: a scanned pack goes on the bill at once, and one that is sold out says so', async ({ browser }) => {
  await retail('Clay mask 50 g', 120_000, 20, '8990002220001');
  await retail('Rose water 60 ml', 70_000, 0, '8990002220002');
  const context = await browser.newContext({ ...as('desk'), viewport: phone });
  const desk = await context.newPage();
  await desk.goto('/team/till');
  await desk.getByRole('button', { name: 'New sale' }).click();
  await desk.getByRole('button', { name: 'Add a product' }).click();
  const find = desk.getByLabel('Search by product name or code');
  await find.fill('8990002220002');
  await find.press('Enter');
  await expect(desk.getByRole('dialog').getByRole('button', { name: /Rose water 60 ml/ })).toBeDisabled();
  await checkPage(desk);
  await find.fill('8990002220001');
  await find.press('Enter');
  await expect(desk.getByRole('dialog')).toBeHidden();
  await expect(desk.getByRole('list', { name: 'Items' })).toContainText('Clay mask 50 g');
  await context.close();
});

test('TBL-061: a discount from reception waits until a manager approves it', async ({ browser }) => {
  await retail('Serum', 200_000);
  const desk = await (await browser.newContext(as('desk'))).newPage();
  await desk.goto('/team/till');
  await desk.getByRole('button', { name: 'New sale' }).click();
  await desk.getByRole('button', { name: 'Add a product' }).click();
  await desk.getByRole('button', { name: /^Serum \d/ }).click();
  await desk.getByRole('button', { name: 'Add a discount' }).click();
  const sheet = desk.getByRole('dialog');
  await sheet.getByLabel('Amount').fill('20000');
  await sheet.getByLabel('Reason').fill('Damaged box');
  await checkPage(desk);
  await sheet.getByRole('button', { name: 'Request discount' }).click();
  await expect(desk.getByText('Waiting for approval')).toBeVisible();
  await expect(desk.getByRole('button', { name: 'Issue the bill' }).first()).toBeDisabled();
  const manager = await (await browser.newContext(as('manager'))).newPage();
  await manager.goto(new URL(desk.url()).pathname);
  await manager.getByRole('button', { name: 'Approve discount' }).click();
  await expect(manager.getByText('Waiting for approval')).toBeHidden();
  await expect(manager.getByRole('button', { name: 'Issue the bill' }).last()).toBeEnabled();
  await desk.context().close();
  await manager.context().close();
});

test('TBL-066: a refund is requested at the till, approved by someone else and recorded as sent', async ({ browser }) => {
  const b = await bill([product(await retail('Mask', 60_000)), product(await retail('Comb', 30_000))]);
  await pay(b.id, 'transfer');
  const desk = await (await browser.newContext(as('desk'))).newPage();
  await desk.goto(`/team/till/${b.id}`);
  await desk.getByRole('button', { name: 'Refund' }).click();
  const sheet = desk.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Refund everything, Rp90.000' }).click();
  await expect(sheet.getByRole('button', { name: 'Refund everything, Rp90.000' })).toBeDisabled();
  await sheet.getByLabel('Reason').fill('Wrong product');
  await checkPage(desk);
  await sheet.getByRole('button', { name: 'Request refund of Rp90.000' }).click();
  await expect(desk.getByText('A refund of Rp90.000 is in progress.')).toBeVisible();
  await desk.goto('/team/refunds');
  const mine = desk.getByRole('listitem').filter({ hasText: b.number });
  await expect(mine).toContainText('Waiting for another person');
  await expect(mine.getByRole('button', { name: 'Approve' })).toHaveCount(0);

  const manager = await (await browser.newContext(as('manager'))).newPage();
  await manager.goto('/team/refunds');
  const row = manager.getByRole('listitem').filter({ hasText: b.number });
  await checkPage(manager);
  await row.getByRole('button', { name: 'Approve' }).click();
  await manager.getByRole('alertdialog').getByRole('button', { name: 'Approve' }).click();
  await row.getByRole('button', { name: 'Record as sent' }).click();
  await manager.getByLabel('Reference of the payment you sent').fill(`OUT${Date.now()}`);
  await manager.getByRole('dialog').getByRole('button', { name: 'Record as sent' }).click();
  await expect(row).toContainText('Refunded');
  await expect(row).toContainText('CN-');
  await desk.context().close();
  await manager.context().close();
});

// In this file because the next test closes the one drawer that every cash payment needs.
test.describe('a group at the till', () => {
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
});

test('TBL-068: the drawer is counted blind and a difference needs another person', async ({ browser }) => {
  const own = await ownDrawer('Laci Uji');
  const desk = await (await browser.newContext()).newPage();
  await enter(desk, own.desk);
  await desk.goto('/team/drawer');
  await desk.getByRole('button', { name: 'Cash out' }).click();
  await desk.getByLabel('Amount').fill('25000');
  await desk.getByLabel('What it is for').selectOption({ index: 1 });
  await desk.getByLabel('Reason').fill('Drinking water');
  await desk.getByRole('button', { name: 'Record cash out' }).click();
  await expect(desk.getByRole('list', { name: 'Cash in and out' })).toContainText('Drinking water');
  await checkPage(desk);
  await desk.getByRole('button', { name: 'Count and close' }).click();
  const sheet = desk.getByRole('dialog');
  await expect(sheet).not.toContainText(/Rp\d/);
  // The app adds up the notes and coins. A sum typed by hand puts them aside.
  await sheet.getByText('Count by note and coin').click();
  await sheet.getByLabel('How many Rp50.000').fill('3');
  await sheet.getByLabel('How many Rp500', { exact: true }).fill('4');
  await expect(sheet.getByLabel('Cash counted')).toHaveValue('152.000');
  await expect(sheet.getByRole('listitem').filter({ hasText: 'Rp50.000' })).toContainText('Rp150.000');
  await checkPage(desk);
  await sheet.getByLabel('Cash counted').fill('1000');
  await expect(sheet.getByLabel('How many Rp50.000')).toHaveValue('');
  await sheet.getByRole('button', { name: 'Save count' }).click();
  await expect(desk.getByRole('heading', { name: /short$/ })).toBeVisible();
  await expect(desk.getByText('Waiting for another person')).toBeVisible();

  const manager = await (await browser.newContext()).newPage();
  await enter(manager, own.manager);
  await manager.goto('/team/drawer');
  await manager.getByLabel('Explain the difference').fill('Checked together');
  await checkPage(manager);
  await manager.getByRole('button', { name: 'Accept and close' }).click();
  await expect(manager.getByRole('heading', { name: 'Open the drawer' })).toBeVisible();
  await manager.getByRole('link', { name: /short/ }).first().click();
  await expect(manager.locator('article.receipt')).toContainText('Drinking water');
  await checkPage(manager);
  await desk.context().close();
  await manager.context().close();
  expect((await own.desk.get(own.path)).current).toBeNull();
});
