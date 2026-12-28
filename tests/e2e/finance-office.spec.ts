import { camera, printed, qr } from './camera.ts';
import { as, BASE, salon } from './env.ts';
import { bill, type Colleague, colleague, doneVisit, enter, findClient, gift, outlet, pay, person, plan, product, retail, storedValue, today } from './finance-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { PASSWORD, proof, Visitor } from './salon.ts';

let who: Colleague;
test.beforeAll(async () => {
  who = await colleague('Intan Honor');
});

test.describe('finance office', () => {
  test.use(as('finance'));

  test('TBL-069: journals must balance before they post, and the trial balance downloads', async ({ page }) => {
    await page.goto('/team/ledger');
    await page.getByRole('button', { name: 'Post a journal' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByLabel('Description').fill('Owner adds bank money');
    await sheet.getByLabel('Account').nth(0).selectOption('1010');
    await sheet.getByLabel('Amount').nth(0).fill('500000');
    await sheet.getByLabel('Account').nth(1).selectOption('3000');
    await sheet.getByLabel('Amount').nth(1).fill('400000');
    await expect(sheet.getByText('Debits and credits differ by Rp100.000.')).toBeVisible();
    await expect(sheet.getByRole('button', { name: 'Send for approval' })).toBeDisabled();
    await sheet.getByLabel('Amount').nth(1).fill('500000');
    await checkPage(page);
    await sheet.getByRole('button', { name: 'Send for approval' }).click();
    await expect(sheet).toBeHidden();
    // It waits for a second person, and only then reaches the books.
    const asked = page.getByRole('listitem').filter({ hasText: 'Owner adds bank money' });
    await expect(asked).toContainText('Waiting for another person');
    await checkPage(page);
    const owner = await person('owner');
    const { requests } = await owner.get(`${outlet()}/ledger?from=${today()}&to=${today()}`);
    await owner.post(`${outlet()}/book-requests/${requests[0].id}/decide`, { approve: true });
    await page.reload();
    await page.getByRole('tab', { name: 'Journals' }).click();
    const row = page.getByRole('listitem').filter({ hasText: 'Owner adds bank money' });
    await checkPage(page);
    await row.getByRole('button', { name: 'Reverse' }).click();
    await page.getByLabel('Reason').fill('Typed twice');
    await page.getByRole('dialog').getByRole('button', { name: 'Reverse' }).click();
    await expect(row.first()).toContainText('Reversed');
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download CSV' }).click();
    expect((await download).suggestedFilename()).toMatch(/^ledger-.*\.csv$/);
  });

  test('TBL-069: an account opens to its postings, which lead to the bill, and going back keeps the dates', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const b = await bill([product(await retail('Mist', 77_000))]);
    await pay(b.id, 'qris', `QL${Date.now()}`);
    await page.goto('/team/ledger');
    await page.getByLabel('From').fill(today());
    await expect(page).toHaveURL(new RegExp(`from=${today()}`));
    await page.getByRole('link', { name: /^QRIS clearing/ }).click();
    await expect(page.getByRole('heading', { name: 'QRIS clearing', level: 1 })).toBeVisible();
    const row = page.getByRole('listitem').filter({ hasText: '77.000 Dr' }).first();
    await expect(row).toContainText('Payment');
    await expect(row).toContainText('Against Client receivables');
    await expect(page.getByText('Closing', { exact: true })).toBeVisible();
    await checkPage(page);
    await row.getByRole('link', { name: /^INV-/ }).click();
    await expect(page).toHaveURL(new RegExp(`/team/till/${b.id}`));
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'QRIS clearing', level: 1 })).toBeVisible();
    await page.getByRole('link', { name: 'Trial balance' }).click();
    await expect(page.getByLabel('From')).toHaveValue(today());
    // The chosen tab is still open after a look at a bill.
    await page.getByRole('tab', { name: 'Journals' }).click();
    await page.getByRole('listitem').filter({ hasText: 'Invoice' }).getByRole('link').first().click();
    await expect(page).toHaveURL(/\/team\/till\//);
    await page.goBack();
    await expect(page.getByRole('tab', { name: 'Journals' })).toHaveAttribute('aria-selected', 'true');
    await checkPage(page);
  });

  test('TBL-069: a provider statement is matched once and the bank receipt closes it', async ({ page }) => {
    const b = await bill([product(await retail('Toner', 100_000))]);
    const reference = `QS${Date.now()}`;
    await pay(b.id, 'qris', reference);
    await page.goto('/team/settlements');
    const add = async (statement: string) => {
      await page.getByRole('button', { name: 'Import statement' }).click();
      const sheet = page.getByRole('dialog');
      await sheet.getByLabel('Provider').fill('Bank Test');
      await sheet.getByLabel('Statement number').fill(statement);
      await sheet.getByLabel('Transactions').fill(`Reference;Amount;Fee\n${reference};100.000;700`);
      await expect(sheet.getByText('Rp99.300 should reach the bank.')).toBeVisible();
      await sheet.getByRole('button', { name: 'Save statement' }).click();
      return sheet;
    };
    const statement = `ST${Date.now()}`;
    await expect(await add(statement)).toBeHidden();
    const again = await add(statement);
    await expect(page.getByText('This statement was already imported.')).toBeVisible();
    await again.getByRole('button', { name: 'Close' }).click();
    const row = page.getByRole('listitem').filter({ hasText: statement });
    // It was the wrong file, so it is taken back, and the provider's own file with more columns follows.
    await row.getByRole('button', { name: 'See the rows' }).click();
    await expect(page.getByRole('dialog').getByRole('listitem').filter({ hasText: reference })).toContainText('Fee Rp700');
    await checkPage(page);
    await page.getByRole('button', { name: 'Take the statement back' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Take the statement back' }).click();
    await expect(row).toBeHidden();
    await page.getByRole('button', { name: 'Import statement' }).click();
    const file = `Bank Test,,,,\nDate,RRN,Gross Amount,MDR Fee,Net\n2026-01-02,${reference},"100,000.00",700.00,"99,300.00"\n`;
    await page.getByLabel('Choose a file').setInputFiles({ name: 'settlement.csv', mimeType: 'text/csv', buffer: Buffer.from(file) });
    await expect(page.getByText('Rp99.300 should reach the bank.')).toBeVisible();
    await page.getByRole('dialog').getByLabel('Provider').fill('Bank Test');
    await page.getByRole('dialog').getByLabel('Statement number').fill(statement);
    await page.getByRole('dialog').getByRole('button', { name: 'Save statement' }).click();
    await row.getByRole('button', { name: 'Match with bank' }).click();
    await page.getByLabel('Amount on the statement').fill('99300');
    await page.getByLabel('Statement reference').fill(`BK${Date.now()}`);
    await page.getByRole('dialog').getByRole('button', { name: 'Money received' }).click();
    await expect(row).toContainText('In the bank');
    await checkPage(page);
  });

  test('TBL-067: a commission rate starts on a date and a period previews what each person earned', async ({ page }) => {
    await page.goto('/team/commission');
    await page.getByRole('button', { name: 'Set a rate' }).click();
    await page.getByLabel('Rate in percent').fill('40');
    await checkPage(page);
    await page.getByRole('button', { name: 'Save rate' }).click();
    await expect(page.getByRole('listitem').filter({ hasText: 'All services' })).toContainText('40%');
    // A rate for one person starts later, is taken back, and one that is in use can end.
    const ownRate = async (from: string) => {
      await page.getByRole('button', { name: 'Set a rate' }).click();
      await page.getByRole('dialog').getByText('Products', { exact: true }).click();
      await page.getByLabel('Person').selectOption({ label: who.name });
      await page.getByLabel('Rate in percent').fill('5');
      await page.getByLabel('Starts on').fill(from);
      await page.getByRole('button', { name: 'Save rate' }).click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
    };
    const own = page.getByRole('listitem').filter({ hasText: who.name });
    await ownRate(new Date(Date.now() + 9 * 86_400_000).toISOString().slice(0, 10));
    await checkPage(page);
    await own.getByRole('button', { name: `Take back All products for ${who.name}` }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Take back' }).click();
    await expect(own).toHaveCount(0);
    await ownRate(today());
    await own.getByRole('button', { name: `End the rate for All products and ${who.name}` }).click();
    await checkPage(page);
    await page.getByRole('dialog').getByRole('button', { name: 'End rate' }).click();
    await expect(own.getByRole('button')).toHaveCount(0);
    await expect(own.getByText('Ended', { exact: true })).toBeVisible();
    const v = await doneVisit(who, 'Ratna Commission');
    await bill([], { visitId: v.id, tips: [{ staffId: who.staffId, amount: 15_000 }] });
    await page.goto('/team/payouts');
    await expect(page.getByRole('listitem').filter({ hasText: who.name })).toContainText('tips Rp15.000');
    await page.getByRole('button', { name: 'New period' }).click();
    await page.getByLabel('From').fill(today());
    await page.getByLabel('To', { exact: true }).fill(today());
    await page.getByRole('dialog').getByRole('button', { name: 'New period' }).click();
    await page.getByRole('main').getByRole('link').filter({ hasText: 'Open' }).first().click();
    await expect(page.getByRole('button', { name: 'Lock period' })).toBeDisabled();
    await expect(page.getByRole('row', { name: new RegExp(who.name) })).toContainText('15.000');
    await checkPage(page);
  });
});

test('TBL-078: a practitioner sees only their own earnings', async ({ browser }) => {
  const own = await (await browser.newContext()).newPage();
  await enter(own, who.api);
  await own.setViewportSize({ width: 390, height: 844 });
  await own.goto('/team/my-earnings');
  await expect(own.getByRole('heading', { name: 'My earnings' })).toBeVisible();
  await expect(own.getByRole('listitem').filter({ hasText: 'Haircut' }).first()).toBeVisible();
  await checkPage(own);
  // A change by finance is news, and leads to its reason.
  await (await person('finance')).post(`${outlet()}/earnings/adjust`, { staffId: who.staffId, amount: 25_000, note: 'Training on Sunday' });
  await own.reload();
  await own.getByRole('button', { name: /^Notices/ }).click();
  await own
    .getByRole('dialog')
    .getByRole('button', { name: /Your earnings were adjusted/ })
    .click();
  await expect(own.getByRole('listitem').filter({ hasText: 'Training on Sunday' })).toContainText('Rp25.000');
  // A notice about a statement opens it. A period can only be locked on a later day, so the answer is made up here.
  await own.route('**/payouts/pay_sample/statements/sta_sample', (route) =>
    route.fulfill({
      json: {
        id: 'sta_sample',
        staff: who.name,
        dateFrom: '2026-11-01',
        dateTo: '2026-11-30',
        state: 'paid',
        paidOn: '2026-12-03',
        commission: 500_000,
        adjustments: 0,
        tips: 20_000,
        total: 520_000,
        minutes: 9_600,
        entries: [],
      },
    }),
  );
  await own.goto('/team/my-earnings?period=pay_sample&statement=sta_sample');
  const sheet = own.getByRole('dialog');
  await expect(sheet).toContainText('Paid');
  await expect(sheet).toContainText('Thu, 3 Dec');
  await checkPage(own);
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(own).toHaveURL(/my-earnings$/);
  const rani = await (await browser.newContext(as('practitioner'))).newPage();
  await rani.goto('/team/my-earnings');
  await expect(rani.getByText('New commission and tips will appear here.')).toBeVisible();
  await own.context().close();
  await rani.context().close();
  await expect(who.api.get(`${outlet()}/payouts`)).rejects.toThrow('403');
});

test('TBL-079: an expense waits for a different person and posts once', async ({ browser }) => {
  const what = `Electricity ${Date.now()}`;
  const manager = await (await browser.newContext(as('manager'))).newPage();
  await manager.goto('/team/expenses');
  await manager.getByRole('button', { name: 'Add an expense' }).click();
  await manager.getByLabel('Category').selectOption({ index: 1 });
  await manager.getByLabel('What it was for').fill(what);
  await manager.getByLabel('Amount').fill('350000');
  await manager.getByLabel('Receipt number').fill(`PLN${Date.now()}`);
  await checkPage(manager);
  await manager.getByRole('button', { name: 'Send for approval' }).click();
  await expect(manager.getByRole('listitem').filter({ hasText: what })).toContainText('Waiting for another person');
  const finance = await (await browser.newContext(as('finance'))).newPage();
  await finance.goto('/team/expenses');
  const row = finance.getByRole('listitem').filter({ hasText: what });
  await row.getByRole('button', { name: 'Approve' }).click();
  await finance.getByRole('alertdialog').getByRole('button', { name: 'Approve' }).click();
  await expect(row).toContainText('Posted to the ledger');
  await checkPage(finance);
  await manager.context().close();
  await finance.context().close();
});

test('TBL-079: a rejected expense is corrected and sent again, and stays on the list of bills until it is paid', async ({ browser }) => {
  const what = `Sewa ${Date.now()}`;
  const manager = await (await browser.newContext(as('manager'))).newPage();
  await manager.goto('/team/expenses');
  await manager.getByRole('button', { name: 'Add an expense' }).click();
  await manager.getByLabel('Category').selectOption({ index: 1 });
  await manager.getByLabel('What it was for').fill(what);
  await manager.getByLabel('Amount').fill('450000');
  await manager.getByText('Not paid yet').click();
  await manager.getByRole('button', { name: 'Send for approval' }).click();
  await expect(manager.getByRole('listitem').filter({ hasText: what })).toContainText('Waiting for another person');
  // A manager does not read the books, so what is owed is not listed here.
  await expect(manager.getByRole('heading', { name: /Still to pay/ })).toHaveCount(0);

  const finance = await (await browser.newContext({ ...as('finance'), viewport: { width: 390, height: 844 } })).newPage();
  await finance.goto('/team/expenses');
  const sent = finance.getByRole('listitem').filter({ hasText: what });
  await sent.getByRole('button', { name: 'Reject' }).click();
  await finance.getByRole('dialog').getByLabel('Reason').fill('Jumlahnya 500 ribu');
  await finance.getByRole('dialog').getByRole('button', { name: 'Reject' }).click();
  await expect(sent).toContainText('Rejected');

  await manager.reload();
  await manager.getByRole('button', { name: `Correct and send again: ${what}` }).click();
  const sheet = manager.getByRole('dialog');
  await expect(sheet).toContainText('Jumlahnya 500 ribu');
  await expect(sheet.getByLabel('What it was for')).toHaveValue(what);
  await checkPage(manager);
  await sheet.getByLabel('Amount').fill('500000');
  await sheet.getByRole('button', { name: 'Send for approval' }).click();
  await expect(manager.getByRole('listitem').filter({ hasText: what })).toHaveCount(2);

  await finance.reload();
  await sent.getByRole('button', { name: 'Approve' }).click();
  await finance.getByRole('alertdialog').getByRole('button', { name: 'Approve' }).click();
  const bill = finance.getByRole('list', { name: 'Bills to pay' }).getByRole('listitem').filter({ hasText: what });
  await expect(bill).toContainText('500.000');
  await checkPage(finance);
  await bill.getByRole('button', { name: /^Record payment/ }).click();
  const paying = finance.getByRole('dialog');
  await paying.getByLabel('Amount paid from the bank').fill('200000');
  await checkPage(finance);
  await paying.getByRole('button', { name: 'Save payment' }).click();
  await expect(bill).toContainText('already paid');
  await bill.getByRole('button', { name: /^Record payment/ }).click();
  await finance.getByRole('dialog').getByRole('button', { name: 'Save payment' }).click();
  await expect(bill).toHaveCount(0);
  await expect(finance.getByRole('listitem').filter({ hasText: what }).filter({ hasText: 'Paid on' })).toHaveCount(1);
  // Another category hides it, its own brings it back.
  const rent = `Kategori lain ${Date.now()}`;
  const { id } = await (await person('finance')).post(`${outlet()}/expenses`, {
    date: today(),
    account: '6200',
    supplier: '',
    description: rent,
    amount: 70_000,
    paidFrom: '1010',
    reference: '',
  });
  await (await person('owner')).post(`${outlet()}/expenses/${id}/decide`, { approve: true, version: 1 });
  await finance.reload();
  const categories = finance.getByRole('radiogroup', { name: 'Expenses shown' });
  const paid = finance.getByRole('listitem').filter({ hasText: what }).filter({ hasText: 'Paid on' });
  await categories.getByRole('radio', { name: /^Wages/ }).click();
  await expect(finance.getByRole('listitem').filter({ hasText: rent })).toBeVisible();
  await expect(paid).toHaveCount(0);
  await checkPage(finance);
  await categories.getByRole('radio', { name: 'All categories' }).click();
  await expect(paid).toHaveCount(1);
  await finance.getByRole('button', { name: `Record again: ${what}` }).click();
  await expect(finance.getByRole('dialog').getByLabel('Amount')).toHaveValue(/500/);
  await manager.context().close();
  await finance.context().close();
});

test('TBL-079: finance starts at what needs attention, and the sender reads why an expense was rejected', async ({ browser }) => {
  const what = `Parkir ${Date.now()}`;
  const send = async (text: string) => {
    await stock.getByRole('button', { name: 'Add an expense' }).click();
    await stock.getByLabel('Category').selectOption({ index: 1 });
    await stock.getByLabel('What it was for').fill(text);
    await stock.getByLabel('Amount').fill('20000');
    await stock.getByRole('button', { name: 'Send for approval' }).click();
    await expect(stock.getByRole('listitem').filter({ hasText: text })).toContainText('Waiting for another person');
  };
  const stock = await (await browser.newContext(as('stock'))).newPage();
  await stock.goto('/team/expenses');
  await send(what);
  await send(`Salah ${what}`);
  const wrong = stock.getByRole('listitem').filter({ hasText: `Salah ${what}` });
  await wrong.getByRole('button', { name: 'Withdraw' }).click();
  await stock.getByRole('alertdialog').getByRole('button', { name: 'Withdraw' }).click();
  await expect(wrong).toContainText('Withdrawn');
  await checkPage(stock);

  const finance = await (await browser.newContext({ ...as('finance'), viewport: { width: 390, height: 844 } })).newPage();
  await finance.goto('/team');
  await expect(finance.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible();
  const bar = finance.getByRole('navigation', { name: 'Main menu' }).getByRole('link');
  expect(await bar.evaluateAll((all) => all.map((a) => a.getAttribute('href')))).toEqual(['/team/overview', '/team/expenses', '/team/settlements', '/team/ledger']);
  await finance.getByRole('link', { name: /to approve/ }).click();
  const row = finance.getByRole('listitem').filter({ hasText: what }).filter({ hasNotText: 'Salah' });
  await row.getByRole('button', { name: 'Reject' }).click();
  const sheet = finance.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Reject' }).click();
  await expect(sheet.getByLabel('Reason')).toBeFocused();
  await sheet.getByLabel('Reason').fill('Nota tidak terbaca');
  await checkPage(finance);
  await sheet.getByRole('button', { name: 'Reject' }).click();
  await expect(row).toContainText('Rejected');
  // The answer comes to the sender, on whatever page they are.
  await stock.goto('/team/stock');
  await stock.getByRole('button', { name: /^Notices/ }).click();
  await stock
    .getByRole('dialog', { name: 'Notices' })
    .getByRole('button', { name: /expense of .* you sent was rejected/ })
    .first()
    .click();
  await expect(stock.getByRole('heading', { name: 'Expenses', level: 1 })).toBeVisible();
  await expect(stock.getByRole('listitem').filter({ hasText: 'Nota tidak terbaca' })).toContainText(what);
  await finance.context().close();
  await stock.context().close();
});

test.describe('prepaid value', () => {
  test.use(as('manager'));

  test('TBL-029 and TBL-070: a package is created, sold and shown with what is left', async ({ page }) => {
    await storedValue(true);
    const name = `Three haircuts ${Date.now()}`;
    await page.goto('/team/plans');
    await page.getByRole('button', { name: 'New package' }).click();
    const sheet = page.getByRole('dialog');
    // Each part that is missing says so, and the page goes to the first one, also when that is a group.
    await sheet.getByRole('button', { name: 'Save draft' }).click();
    await expect(sheet.getByLabel('Name in Indonesian')).toBeFocused();
    await expect(sheet.getByText('Choose at least one service.')).toBeAttached();
    await expect(sheet.getByText('Enter a number from 1 to 100.')).toBeAttached();
    await checkPage(page);
    await sheet.getByLabel('Name in Indonesian').fill(`Tiga potong ${name}`);
    await sheet.getByLabel('Name in English').fill(name);
    await sheet.getByRole('button', { name: 'Save draft' }).click();
    await expect(sheet.getByRole('group', { name: 'Services it covers' }).getByRole('checkbox').first()).toBeFocused();
    await sheet.getByRole('checkbox', { name: 'Haircut' }).click();
    await sheet.getByLabel('Number of visits').fill('3');
    await sheet.getByLabel('Package price').fill('480000');
    await sheet.getByLabel('Valid for how many days').fill('90');
    await expect(sheet.getByText('Rp160.000 for each visit')).toBeVisible();
    await checkPage(page);
    await sheet.getByRole('button', { name: 'Save draft' }).click();
    const row = page.getByRole('listitem').filter({ hasText: name });
    // A draft can still be corrected.
    await row.getByRole('button', { name: `Edit: ${name}` }).click();
    await expect(sheet.getByLabel('Number of visits')).toHaveValue('3');
    await expect(sheet.getByRole('checkbox', { name: 'Haircut' })).toBeChecked();
    await sheet.getByLabel('Package price').fill('450000');
    await checkPage(page);
    await sheet.getByRole('button', { name: 'Save draft' }).click();
    await expect(row).toContainText('Rp450.000');
    await row.getByRole('button', { name: 'Start selling' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Start selling' }).click();
    await expect(row).toContainText('On sale');
    await expect(row.getByRole('button', { name: `Edit: ${name}` })).toHaveCount(0);
    const next = `Dearer haircuts ${Date.now()}`;
    // The next one starts from it, and the one on sale stays as it is.
    await row.getByRole('button', { name: `Make a similar one: ${name}` }).click();
    await sheet.getByLabel('Name in English').fill(next);
    await sheet.getByLabel('Name in Indonesian').fill(next);
    await sheet.getByLabel('Package price').fill('600000');
    await sheet.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByRole('listitem').filter({ hasText: next })).toContainText('Rp600.000');
    await expect(row).toContainText('Rp450.000');
    // Messages fade in and out, so measure colours once they are gone.
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 });
    await checkPage(page);

    const { packages } = await (await person('manager')).get('/v1/plans');
    const client = `Wulan ${Date.now()}`;
    await doneVisit(who, client, 'brows');
    const b = await bill([plan('package', packages.find((p: { nameEn: string }) => p.nameEn === name).id)], { clientId: await findClient(client) });
    await pay(b.id, 'card');
    await page.goto('/team/prepaid');
    await page.getByLabel('Name or phone number').fill(client);
    await page.getByRole('button', { name: 'Search' }).click();
    await page.getByRole('button', { name: new RegExp(client) }).click();
    await expect(page.getByRole('listitem').filter({ hasText: name })).toContainText('3 of 3 visits left');
    await expect(page.getByText('Differs from the ledger')).toHaveCount(0);
    await checkPage(page);

    // The same answer stands in the client's profile, and leads back here.
    await page.goto(`/team/clients/${await findClient(client)}`);
    await expect(page.getByRole('list', { name: 'Still to use' }).getByRole('listitem')).toContainText([/3 of 3 visits left.*Valid until/]);
    await checkPage(page);
    await page.getByRole('link', { name: 'Open prepaid balances' }).click();
    await expect(page.getByRole('heading', { name: client })).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: name })).toContainText('3 of 3 visits left');
  });

  test('TBL-070: the till shows what is left on a gift code before it is used', async ({ page }) => {
    await storedValue(true);
    const code = await giftCode(40_000);
    const b = await bill([product(await retail(`Rose balm ${Date.now()}`, 90_000))]);
    await page.goto(`/team/till/${b.id}`);
    await page.getByRole('button', { name: 'Credit', exact: true }).click();
    const sheet = page.getByRole('dialog');
    const check = sheet.getByRole('button', { name: 'See what is left' });
    await expect(check).toBeDisabled();
    await sheet.getByLabel('Gift code').fill('WRONG-CODE');
    await check.click();
    await expect(sheet.getByText('This gift code is not known. Check it again.')).toBeVisible();
    await sheet.getByLabel('Gift code').fill(code.toLowerCase());
    await check.click();
    await expect(sheet.getByRole('status')).toContainText('Rp40.000');
    // No more than the card holds is taken from it.
    await expect(sheet.getByLabel('Amount')).toHaveValue(/^40\.?000$/);
    await checkPage(page);
  });

  test('TBL-070: a gift code is shown once, after payment, and must be handed over', async ({ page }) => {
    await storedValue(true);
    const b = await bill([gift(150_000)]);
    await page.goto(`/team/till/${b.id}`);
    await page.getByRole('button', { name: 'Card' }).click();
    await page.getByRole('button', { name: 'Continue to checking' }).click();
    await page.getByLabel('Terminal approval number').fill(`AP${Date.now()}`);
    await page.getByRole('checkbox').click();
    await page.getByRole('button', { name: 'Money received' }).click();
    const codes = page.getByRole('dialog', { name: 'The gift code is ready' });
    await expect(codes).toContainText('Worth Rp150.000');
    await expect(codes.getByRole('img', { name: 'Code to see what is left' })).toBeVisible();
    // The paper for the client holds the code and nothing of the till.
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('[data-gift-paper]')).toContainText('Worth Rp150.000');
    await expect(codes).toBeHidden();
    await page.emulateMedia({ media: 'screen' });
    await expect(codes.getByRole('button', { name: 'Close' }).last()).toBeDisabled();
    await checkPage(page);
    await codes.getByRole('checkbox').click();
    await codes.getByRole('button', { name: 'Close' }).last().click();
    await page.reload();
    await expect(page.getByRole('heading', { name: b.number })).toBeVisible();
    await expect(codes).toHaveCount(0);
  });
});

/** Sell a gift card and give back its code. */
async function giftCode(amount: number): Promise<string> {
  const b = await bill([gift(amount)]);
  return (await pay(b.id, 'card')).gifts[0].code;
}

test('TBL-070: whoever holds a gift card sees what is left on it, by scanning or typing the code', async ({ browser }) => {
  await storedValue(true);
  const code = await giftCode(120_000);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-GB' });
  const page = await context.newPage();
  await page.goto(`/gift#${code}`);
  await expect(page.getByRole('status').filter({ hasText: /120\.000/ })).toBeVisible();
  // The code works like cash, so it does not stay in the address.
  expect(new URL(page.url()).hash).toBe('');
  await checkPage(page);
  await page.goto('/account');
  await page.locator('main a[href="/gift"]').click();
  await expect(page).toHaveURL(/\/gift$/);
  const field = page.locator('main input[maxlength="40"]');
  await field.fill('AAAA-BBBB-CCCC');
  await page.locator('main button[type=submit]').click();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await field.fill(code.replaceAll('-', ''));
  await expect(field).not.toHaveAttribute('aria-invalid', 'true');
  await page.locator('main button[type=submit]').click();
  await expect(page.getByRole('status').filter({ hasText: /120\.000/ })).toBeVisible();
  await context.close();
});

test('TBL-070: a client sees the credit the salon gave them in their account', async ({ browser }) => {
  await storedValue(true);
  const name = `Citra ${Date.now()}`;
  const handle = `citra-${Date.now()}@example.test`;
  const client = await new Visitor(BASE).open();
  const { clientId } = await client.post('/v1/account/register', { handle, name, proof: await proof(client, handle, PASSWORD), locale: 'en' });
  await (await person('manager')).post(`${outlet()}/credits`, { clientId, amount: 75_000, reason: 'Apology', validDays: 90 });
  const context = await browser.newContext({ storageState: client.storage(), viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto('/account');
  await page.getByRole('link', { name: 'Packages and credit' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Credit from the salon' })).toContainText('Rp75.000');
  await checkPage(page);
  await page.goto('/account/notices');
  const news = page.getByRole('listitem').filter({ hasText: 'The salon gave you credit of Rp75.000.' });
  await news.getByRole('link', { name: 'Packages and credit' }).click();
  await expect(page).toHaveURL(/\/account\/prepaid$/);
  await context.close();
});

test('TBL-029: a client books from their package and sees that it pays', async ({ browser }) => {
  await storedValue(true);
  const name = `Packed course ${Date.now()}`;
  const handle = `paket-${Date.now()}@example.test`;
  const client = await new Visitor(BASE).open();
  const { clientId } = await client.post('/v1/account/register', { handle, name: 'Paula Paket', proof: await proof(client, handle, PASSWORD), locale: 'en' });
  const { branch, service } = salon();
  const owner = await person('owner');
  const { id } = await owner.post('/v1/plans', {
    kind: 'package',
    nameId: `Paket ${name}`,
    nameEn: name,
    price: 480_000,
    serviceIds: [service.cut],
    branchIds: [branch],
    visits: 3,
    validDays: 90,
  });
  await owner.post(`/v1/plans/${id}/state`, { kind: 'package', state: 'active' });
  await pay((await bill([plan('package', id)], { clientId })).id, 'card');

  const context = await browser.newContext({ storageState: client.storage(), viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto('/account/prepaid');
  const row = page.getByRole('listitem').filter({ hasText: name });
  await expect(row).toContainText('3 of 3 visits left');
  await checkPage(page);
  await row.getByRole('link', { name: 'Book Haircut' }).click();
  await expect(page).toHaveURL(/\/book\?.*(service|pick)=/);
  await expect(page.getByText('No service chosen yet.')).toHaveCount(0);
  await page.goto(`/book?pick=${service.cut}.${who.staffId}.&step=time`);
  for (let week = 0; week < 3; week++) await page.getByRole('button', { name: 'Next week' }).click();
  await page.getByRole('radiogroup', { name: 'Start time' }).getByRole('radio').first().click();
  await page.getByRole('button', { name: /^Take / }).click();
  await expect(page.getByText(`Haircut is paid with your package ${name}.`)).toBeVisible();
  await checkPage(page);

  await client.open();
  const { quote, slots } = await client.post('/v1/availability', {
    branchId: branch,
    selections: [service.cut, service.brows].map((serviceId) => ({ serviceId, optionIds: [], staffId: who.staffId })),
    date: new Date(Date.now() + 7 * 3600_000 + 8 * 86400_000).toISOString().slice(0, 10),
  });
  const { holdId } = await client.post('/v1/holds', { branchId: branch, quoteId: quote.id, offerId: slots[0].offerId });
  const { visitId } = await client.post('/v1/bookings', { holdId, policyId: quote.policyId, acceptTotal: quote.total });
  await page.goto(`/visits/${visitId}`);
  await expect(page.getByRole('listitem').filter({ hasText: 'Haircut' })).toContainText(`Paid with your package ${name}`);
  await expect(page.getByRole('listitem').filter({ hasText: 'brow' })).not.toContainText('Paid with');
  await expect(page.getByText('Still to pay at the salon')).toBeVisible();
  await checkPage(page);
  // Once the visit is set aside, cancelling in time says that it goes back.
  await expect(async () => {
    await fetch(`${BASE}/cdn-cgi/handler/scheduled`);
    await page.goto('/account/prepaid');
    await expect(row).toContainText('2 of 3 visits left', { timeout: 1000 });
  }).toPass({ timeout: 30_000 });
  await page.goto(`/visits/${visitId}`);
  await page.getByRole('button', { name: 'Cancel the visit' }).click();
  await expect(page.getByRole('dialog')).toContainText('The visit goes back to your package.');
  await checkPage(page);
  await context.close();
});

test.describe('till settings', () => {
  test.use(as('owner'));
  test('TBL-063: the QRIS sticker is read with the camera of a phone, which goes off again', async ({ page }) => {
    const sticker = '00020101021126180014ID.CO.QRIS.WWW53033605802ID5912SALON KEMANG6304ABCD';
    await camera(page, sticker);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/team/till-settings');
    await page.getByRole('button', { name: 'Scan with the camera' }).click();
    await expect(page.getByLabel('Text of the salon’s static QRIS code')).toHaveValue(sticker);
    await expect(page.getByLabel('Merchant name')).toHaveValue('SALON KEMANG');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { live(): number }).live())).toBe(0);
    await checkPage(page);
  });
  test('TBL-063: a phone whose browser reads no QR codes scans the sticker all the same', async ({ page }) => {
    const sticker = '00020101021126180014ID.CO.QRIS.WWW53033605802ID5912SALON KEMANG6304ABCD';
    await printed(page, qr(sticker));
    await page.goto('/team/till-settings');
    await page.getByRole('button', { name: 'Scan with the camera' }).click();
    await expect(page.getByLabel('Text of the salon’s static QRIS code')).toHaveValue(sticker);
  });
  test('TBL-063: without permission for the camera the page says what to do instead', async ({ page }) => {
    await camera(page, null);
    await page.goto('/team/till-settings');
    await page.getByRole('button', { name: 'Scan with the camera' }).click();
    await expect(page.getByRole('dialog')).toContainText('paste the text of the code');
    await checkPage(page);
  });
  test('TBL-063: only a complete static QRIS text is accepted', async ({ page }) => {
    await page.goto('/team/till-settings');
    await page.getByLabel('Text of the salon’s static QRIS code').fill('000201010211broken');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('This is not a complete static QRIS text.')).toBeVisible();
    await checkPage(page);
  });
});

test.describe('till settings for finance', () => {
  test.use(as('finance'));
  test('TBL-063: someone who cannot change the till settings reads them as text', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/team/till-settings');
    await expect(page.getByText('A manager or the owner changes these settings.')).toBeVisible();
    await expect(page.getByRole('main').getByRole('textbox')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save' })).toHaveCount(0);
    await checkPage(page);
  });
});
