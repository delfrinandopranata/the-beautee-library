import { camera, ean13, printed } from './camera.ts';
import { bookVisit, colleague, enter, joins, ownService, startVisit } from './care-scene.ts';
import { as, salon } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { api } from './ops-helpers.ts';

const outlet = () => `/v1/branches/${salon().branch}`;
const newProduct = async (name: string, sku: string, qty: number, more: object = {}) => {
  const id = (await (await api('stock')).post('/v1/stock/products', { sku, barcode: '', name, kind: 'backbar', baseUnit: 'ml', packSize: 1000, price: null, ...more }))
    .id as string;
  if (qty) await (await api('manager')).post(`${outlet()}/stock/products/${id}/opening`, { lotCode: `${sku}-A`, qty, cost: 100_000 });
  return id;
};

test('a product is added, ordered, approved by someone else and received in part', async ({ browser }) => {
  await (await api('stock')).post('/v1/stock/suppliers', { name: 'Toko Uji Jaya', contact: 'Budi, 0812-3456-7890', terms: '' });
  const keeper = await browser.newContext(as('stock'));
  const stock = await keeper.newPage();
  await stock.goto('/team/stock');
  await stock.getByRole('button', { name: 'Add product' }).click();
  const form = stock.getByRole('dialog');
  await form.getByLabel('Name').fill('Sampo uji 250 ml');
  await form.getByLabel('Product code').fill('E2E-250');
  await form.getByLabel('Barcode').fill('8990001112223');
  await form.getByLabel('Pack size').fill('250');
  await form.getByLabel('Selling price').fill('185000');
  await checkPage(stock);
  await form.getByRole('button', { name: 'Add product' }).click();
  await expect(stock.getByRole('heading', { name: 'Sampo uji 250 ml' })).toBeVisible();

  await stock.goto('/team/purchases');
  await stock.getByRole('button', { name: 'New order' }).click();
  const order = stock.getByRole('dialog');
  // The only supplier is chosen from the start.
  await order.getByLabel('Supplier').selectOption('');
  await order.getByRole('button', { name: 'Save order' }).click();
  await expect(order.getByLabel('Supplier')).toBeFocused();
  await expect(order.getByText('Add at least one product.')).toBeVisible();
  await checkPage(stock);
  await order.getByLabel('Supplier').selectOption({ label: 'Toko Uji Jaya' });
  // A scanner types the barcode and ends with Enter.
  await order.getByLabel('Add a product').fill('8990001112223');
  await order.getByLabel('Add a product').press('Enter');
  await order.getByLabel(/Quantity: full packs/).fill('10');
  await order.getByLabel('Cost for this quantity').fill('900000');
  await order.getByRole('button', { name: 'Save order' }).click();
  await expect(stock.getByText('This order is waiting for another manager or the owner')).toBeVisible();
  await expect(stock.getByRole('button', { name: 'Approve order' })).toHaveCount(0);
  const url = stock.url();
  await checkPage(stock);

  const boss = await browser.newContext(as('manager'));
  const manager = await boss.newPage();
  await manager.goto(url);
  await manager.getByRole('button', { name: 'Approve order' }).click();
  await expect(manager.getByText('Approved', { exact: true })).toBeVisible();

  await stock.reload();
  await expect(stock.getByText('Not sent to the supplier yet')).toBeVisible();
  await stock.getByRole('button', { name: 'Send to supplier' }).click();
  const letter = stock.getByRole('dialog');
  const words = await letter.getByLabel('Message').inputValue();
  expect(words).toContain('- Sampo uji 250 ml: 10 packs of 250 ml');
  expect(words).not.toMatch(/900/);
  await expect(letter.getByRole('link', { name: 'Open WhatsApp' })).toHaveAttribute('href', /^https:\/\/wa\.me\/6281234567890\?text=Hello/);
  await checkPage(stock);
  await letter.getByRole('button', { name: 'Mark as sent' }).click();
  await expect(stock.getByText('Not sent to the supplier yet')).toHaveCount(0);
  await expect(stock.getByRole('button', { name: 'Write to the supplier again' })).toBeVisible();
  await stock.getByRole('button', { name: 'Record a delivery' }).click();
  const box = stock.getByRole('dialog');
  await box.getByLabel('Delivery note number').fill('SJ-E2E-1');
  const packs = box.getByLabel(/What arrived: full packs/);
  await packs.fill('11');
  await expect(box.getByText('That is more than was ordered.')).toBeVisible();
  await expect(box.getByRole('button', { name: 'Save what arrived' })).toBeDisabled();
  await packs.fill('5');
  await box.getByLabel('Lot number').fill('LOT-5');
  await checkPage(stock);
  await box.getByRole('button', { name: 'Save what arrived' }).click();
  await expect(stock.getByText('Partly delivered')).toBeVisible();
  await expect(stock.getByText('Still due: 5 packs')).toBeVisible();
  // The same delivery note a second time adds nothing.
  await stock.getByRole('button', { name: 'Record a delivery' }).click();
  await box.getByLabel('Delivery note number').fill('SJ-E2E-1');
  await packs.fill('5');
  await box.getByLabel('Lot number').fill('LOT-5');
  await box.getByRole('button', { name: 'Save what arrived' }).click();
  await expect(stock.getByText('This delivery note was already recorded. Nothing was added twice.').first()).toBeVisible();
  await stock.goto('/team/stock');
  await stock.getByLabel('Find a product').fill('E2E-250');
  await expect(stock.getByRole('link', { name: /Sampo uji 250 ml/ })).toContainText(/1[.,]250 ml/);
  // The next order starts from this one: supplier, quantity and price.
  await stock.goto('/team/purchases');
  await stock.getByRole('button', { name: 'New order' }).click();
  await order.getByLabel('Add a product').fill('8990001112223');
  await order.getByLabel('Add a product').press('Enter');
  await expect(order.getByLabel('Supplier').locator('option:checked')).toHaveText('Toko Uji Jaya');
  await expect(order.getByLabel(/Quantity: full packs/)).toHaveValue('10');
  await order.getByLabel(/Quantity: full packs/).fill('5');
  await expect(order.getByLabel('Cost for this quantity')).toHaveValue(/^450[.,]000$/);
  await expect(order.getByText(/^Last time: 10 packs/)).toBeVisible();
  await checkPage(stock);
  await keeper.close();
  await boss.close();
});

test('product prices go up together, with the new price shown first', async ({ browser }) => {
  const keeper = await api('stock');
  for (const [i, price] of [50_000, 80_000].entries())
    await keeper.post('/v1/stock/products', { sku: `E2E-NAIK-${i}`, barcode: '', name: `Serum naik ${i}`, kind: 'retail', baseUnit: 'pc', packSize: 1, price });
  const context = await browser.newContext({ ...as('stock'), viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto('/team/stock');
  await page.getByRole('button', { name: 'Change prices' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('How much').fill('12');
  // Other tests sell the other products at their price.
  await sheet.getByRole('checkbox', { name: 'All products' }).click();
  await sheet.getByRole('button', { name: 'Change prices' }).click();
  await expect(sheet.getByText('Choose products whose price changes.')).toBeInViewport();
  await expect(sheet.getByRole('checkbox', { name: 'All products' })).toBeFocused();
  for (const i of [0, 1]) await sheet.getByRole('checkbox', { name: `Serum naik ${i}` }).click();
  await expect(sheet.getByText('Rp80.000 becomes Rp90.000')).toBeVisible();
  await checkPage(page);
  await sheet.getByRole('button', { name: 'Change 2 prices' }).click();
  await expect(page.getByText('2 prices changed')).toBeVisible();
  await expect(page.getByRole('link', { name: /Serum naik 1/ })).toContainText('Rp90.000');
  await context.close();
});

test('price labels are printed for the chosen products, with bars that the till can read (TBL-071)', async ({ browser }) => {
  const keeper = await api('stock');
  const make = (sku: string, name: string, barcode: string) =>
    keeper.post('/v1/stock/products', { sku, barcode, name, kind: 'retail', baseUnit: 'pc', packSize: 1, price: 65_000 });
  await make('E2E-LABEL-1', 'Sisir label', '5901234123457');
  await make('E2E-LABEL-2', 'Masker label dengan nama yang panjang sekali untuk rambut kering', '');
  const context = await browser.newContext({ ...as('stock'), viewport: { width: 320, height: 640 } });
  const page = await context.newPage();
  await page.goto('/team/stock');
  await page.getByRole('link', { name: 'Price labels' }).click();
  await page.getByRole('checkbox', { name: /^All products/ }).click();
  await expect(page.getByRole('button', { name: 'Print 0 labels' })).toBeDisabled();
  for (const name of [/^Sisir label/, /^Masker label/]) await page.getByRole('checkbox', { name }).click();
  const labels = page.getByRole('list', { name: 'Price labels' }).getByRole('listitem');
  await expect(labels).toHaveCount(2);
  const comb = labels.filter({ hasText: 'Sisir label' });
  await expect(comb).toContainText('Rp65.000');
  await expect(comb.locator('svg path')).toHaveCount(1);
  await expect(labels.filter({ hasText: 'Masker label' }).locator('svg')).toHaveCount(0);
  await checkPage(page);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('button', { name: 'Print 2 labels' })).toBeHidden();
  await expect(comb).toBeVisible();
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
  await context.close();
});

test('the keeper sees what the stock cost, and what may go to waste (TBL-071)', async ({ browser }) => {
  const keeper = await api('stock');
  const manager = await api('manager');
  const later = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  const make = async (name: string, cost: number | null, expiresOn: string | null) => {
    const { id } = await keeper.post('/v1/stock/products', { sku: `E2E-${name}`, barcode: '', name, kind: 'backbar', baseUnit: 'ml', packSize: 100, price: null });
    await manager.post(`${outlet()}/stock/products/${id}/opening`, { lotCode: 'N1', qty: 250, expiresOn, cost });
  };
  await make('Nilai segera', 40_000, later(10));
  await make('Nilai lama', 90_000, later(400));
  await make('Nilai kosong', null, null);
  const context = await browser.newContext({ ...as('stock'), viewport: { width: 320, height: 640 } });
  const page = await context.newPage();
  await page.goto('/team/stock-value');
  await expect(page.getByRole('heading', { name: 'Stock value', level: 1 })).toBeVisible();
  const row = (name: string) => page.getByRole('listitem').filter({ hasText: name });
  await expect(page.getByText(/without a purchase price/)).toBeVisible();
  await page.getByRole('radio', { name: 'Expiring soon' }).click();
  await expect(row('Nilai segera')).toContainText('Rp40.000');
  await expect(row('Nilai segera')).toContainText('2 packs and 50 ml');
  await expect(row('Nilai lama')).toHaveCount(0);
  await checkPage(page);
  await page.getByRole('radio', { name: 'Standing still' }).click();
  await expect(row('Nilai segera')).toHaveCount(0);
  await context.close();
});

test('the keeper compares suppliers and sees which price went up (TBL-073)', async ({ browser }) => {
  const keeper = await api('stock');
  const manager = await api('manager');
  const { id: supplierId } = await keeper.post('/v1/stock/suppliers', { name: 'CV Laporan' });
  const { id: productId } = await keeper.post('/v1/stock/products', {
    sku: 'E2E-LAPORAN',
    barcode: '',
    name: 'Masker laporan',
    kind: 'backbar',
    baseUnit: 'ml',
    packSize: 100,
    price: null,
  });
  for (const [i, cost] of [40_000, 50_000].entries()) {
    const { id } = await keeper.post(`${outlet()}/stock/orders`, { supplierId, lines: [{ productId, qty: 100, cost }] });
    await manager.post(`${outlet()}/stock/orders/${id}/approve`, { version: 1 });
    await keeper.post(`${outlet()}/stock/orders/${id}/receive`, { reference: `LAP-${i}`, version: 2, lines: [{ productId, qty: 100, cost, lotCode: `LAP-${i}` }] });
    // Prices follow each other by the second.
    await new Promise((done) => setTimeout(done, 1100));
  }
  for (const viewport of [
    { width: 320, height: 640 },
    { width: 1280, height: 800 },
  ]) {
    const context = await browser.newContext({ ...as('stock'), viewport });
    const page = await context.newPage();
    await page.goto('/team/supplier-report');
    await expect(page.getByRole('heading', { name: 'Supplier report', level: 1 })).toBeVisible();
    const supplier = page
      .getByRole(viewport.width < 640 ? 'listitem' : 'row')
      .filter({ hasText: 'CV Laporan' })
      .first();
    await expect(supplier).toContainText('Rp90.000');
    const price = page.getByRole('listitem').filter({ hasText: 'Masker laporan' });
    await expect(price).toContainText('Rp40.000 to Rp50.000 a pack');
    await expect(price).toContainText('Up 25%');
    await checkPage(page);
    await context.close();
  }
});

test('a product price can start on a later day, and be cancelled before it does', async ({ browser }) => {
  const keeper = await api('stock');
  for (const name of ['Serum nanti', 'Serum tetap'])
    await keeper.post('/v1/stock/products', { sku: `E2E-${name}`, barcode: '', name, kind: 'retail', baseUnit: 'pc', packSize: 1, price: 50_000 });
  const context = await browser.newContext({ ...as('stock'), viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto('/team/stock');
  await page.getByRole('button', { name: 'Change prices' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('How much').fill('20');
  await sheet.getByRole('checkbox', { name: 'All products' }).click();
  await sheet.getByRole('checkbox', { name: 'Serum nanti' }).click();
  await sheet.getByRole('radio', { name: 'On a date' }).click();
  await expect(sheet.getByLabel('Starts on')).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  await checkPage(page);
  await sheet.getByRole('button', { name: 'Change 1 price' }).click();
  await expect(page.getByText(/^1 price changes on /)).toBeVisible();
  const row = page.getByRole('link', { name: /Serum nanti/ });
  await expect(row).toContainText(/Rp50\.000.*Rp60\.000 from /);
  // It cannot be planned a second time.
  await page.getByRole('button', { name: 'Change prices' }).click();
  await expect(sheet.getByRole('checkbox', { name: 'Serum nanti' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await row.click();
  await expect(page.getByText(/^Rp60\.000 from /)).toBeVisible();
  await checkPage(page);
  await page.getByRole('button', { name: 'Cancel the new price' }).click();
  await expect(page.getByText('The current price stays')).toBeVisible();
  await expect(page.getByText(/^Rp60\.000 from /)).toHaveCount(0);
  await context.close();
});

test('a phone whose browser reads no barcodes scans a pack all the same', async ({ browser }) => {
  const [barcode, sku] = ['8990001112227', 'E2E-IPHONE'];
  await (await api('stock')).post('/v1/stock/products', { sku, barcode, name: 'Krim tanpa pembaca', kind: 'backbar', baseUnit: 'ml', packSize: 100, price: null });
  const context = await browser.newContext({ ...as('stock'), viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const refused: string[] = [];
  page.on('console', (m) => m.type() === 'error' && refused.push(m.text()));
  await printed(page, [ean13(barcode)]);
  await page.goto('/team/stock');
  await page.getByRole('button', { name: 'Scan with the camera' }).click();
  await expect(page.getByRole('heading', { name: 'Krim tanpa pembaca' })).toBeVisible();
  // The reader stops with the camera, and nothing it did was refused.
  await expect.poll(() => page.workers().length).toBe(0);
  expect(refused).toEqual([]);
  await context.close();
});

test('the keeper starts at the shelf and orders what is used up, once', async ({ browser }) => {
  await (await api('stock')).post('/v1/stock/suppliers', { name: 'Toko Rak Kosong', contact: '', terms: '' });
  const id = await newProduct('Masker habis', 'E2E-LOW', 0);
  await (await api('stock')).put(`${outlet()}/stock/products/${id}/reorder`, { qty: 1000 });
  const context = await browser.newContext({ ...as('stock'), viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto('/team');
  await expect(page.getByRole('heading', { name: 'Products & stock', level: 1 })).toBeVisible();
  const bar = page.getByRole('navigation', { name: 'Main menu' }).getByRole('link');
  expect(await bar.evaluateAll((all) => all.map((a) => a.getAttribute('href')))).toEqual(['/team/stock', '/team/purchases', '/team/transfers', '/team/counts']);
  const row = page.getByRole('list', { name: 'All products' }).getByRole('link', { name: /Masker habis/ });
  await expect(row).toContainText('None left');
  await checkPage(page);
  // Everything that is low goes on one order, with what is left of it beside the question how much.
  await page.getByRole('button', { name: 'Order what is low' }).click();
  const order = page.getByRole('dialog', { name: 'New order' });
  await expect(order.getByRole('listitem').filter({ hasText: 'Masker habis' })).toContainText('0 ml ready to use in this outlet');
  await checkPage(page);
  await page.keyboard.press('Escape');

  await row.click();
  await page.getByRole('button', { name: 'Order this product' }).click();
  await order.getByLabel('Supplier').selectOption({ label: 'Toko Rak Kosong' });
  await order.getByLabel(/Quantity: full packs/).fill('2');
  await order.getByLabel('Cost for this quantity').fill('300000');
  await order.getByRole('button', { name: 'Save order' }).click();
  await expect(page.getByText('This order is waiting for another manager or the owner')).toBeVisible();
  await page.goto(`/team/stock/${id}`);
  await expect(page.getByText('On order', { exact: true })).toBeVisible();
  await checkPage(page);
  // It is still used up, but no longer among what has to be ordered.
  await page.goto('/team/stock');
  await expect(row).toContainText(/2[.,]000 ml ordered/);
  await expect(row).toContainText('None left');
  await expect(
    page
      .getByText(/running low$/)
      .locator('..')
      .filter({ hasText: 'Masker habis' }),
  ).toHaveCount(0);
  await context.close();
});

test('a counted difference changes the stock only after someone else accepts it', async ({ browser }) => {
  const id = await newProduct('Toner hitung', 'E2E-CNT', 1000);
  const keeper = await browser.newContext(as('stock'));
  const stock = await keeper.newPage();
  await stock.goto('/team/counts');
  await stock.getByRole('button', { name: 'Start counting' }).click();
  await stock.getByLabel('Find a product or lot').fill('E2E-CNT');
  await expect(stock.getByText(/1[.,]000 ml on record/)).toHaveCount(0);
  await stock.getByLabel(/in an open pack/).fill('965');
  await checkPage(stock);
  await stock.getByRole('button', { name: 'Hand in count' }).click();
  await expect(stock.getByText('1 lot differs from the records.')).toBeVisible();
  await expect(stock.getByRole('button', { name: 'Check differences' })).toHaveCount(0);

  const boss = await browser.newContext(as('manager'));
  const manager = await boss.newPage();
  // News of it leads whoever may decide to the count.
  await manager.goto('/team');
  await manager.getByRole('button', { name: 'Notices' }).click();
  await manager
    .getByRole('dialog')
    .getByRole('button', { name: /A stock count shows differences/ })
    .first()
    .click();
  await expect(manager).toHaveURL(/\/team\/counts$/);
  await manager.getByRole('button', { name: 'Check differences' }).first().click();
  const sheet = manager.getByRole('dialog');
  await expect(sheet.getByText('35 ml missing')).toBeVisible();
  for (const answer of ['Accept and adjust stock', 'Ask for a new count']) {
    await sheet.getByRole('button', { name: answer }).click();
    await expect(sheet.getByLabel('Explanation')).toBeFocused();
    await expect(sheet.getByLabel('Explanation')).toHaveAccessibleDescription(/Fill this in\.$/);
  }
  await sheet.getByLabel('Explanation').fill('Tumpah saat dibuka');
  await checkPage(manager);
  await sheet.getByRole('button', { name: 'Accept and adjust stock' }).click();
  await expect(manager.getByText('Accepted').first()).toBeVisible();
  // What was accepted can be read again, also by whoever counted.
  await stock.reload();
  await stock.getByRole('listitem').filter({ hasText: 'Tumpah saat dibuka' }).getByRole('button', { name: 'See differences' }).click();
  await expect(stock.getByRole('dialog').getByText('35 ml missing')).toBeVisible();
  await expect(stock.getByRole('dialog').getByRole('button', { name: 'Accept and adjust stock' })).toHaveCount(0);
  await checkPage(stock);
  await manager.goto(`/team/stock/${id}`);
  await expect(manager.getByText('965 ml ready to use in this outlet')).toBeVisible();
  await expect(manager.getByText('Adjusted to a count')).toBeVisible();
  await keeper.close();
  await boss.close();
});

test('a count survives a reload and a look at another page, and a scan finds the product (TBL-074)', async ({ browser }) => {
  await newProduct('Krim pindai', 'E2E-SCN', 1, { barcode: '8990001114449', baseUnit: 'pc', packSize: 1 });
  const keeper = await browser.newContext({ ...as('stock'), viewport: { width: 390, height: 844 } });
  const stock = await keeper.newPage();
  await stock.goto('/team/counts');
  await stock.getByRole('button', { name: 'Start counting' }).click();
  const find = stock.getByLabel('Find a product or lot');
  await find.fill('8990001114449');
  await find.press('Enter');
  const amount = stock.getByLabel('Lot E2E-SCN-A');
  await expect(amount).toBeFocused();
  await stock.keyboard.type('7');
  await expect(stock.getByText(/^1 of \d+ lots counted$/)).toBeVisible();
  // What is counted stays in place while typing, and is gone from the list the next time it is asked for.
  await stock.getByRole('radio', { name: 'Not counted yet' }).click();
  await expect(stock.getByText('Nothing matches')).toBeVisible();
  await stock.getByRole('radio', { name: 'All' }).click();
  await expect(amount).toHaveValue('7');

  await stock.reload();
  await expect(stock.getByText('A count is not handed in yet')).toBeVisible();
  await expect(stock.getByText(/^1 lot counted, started at/)).toBeVisible();
  await expect(stock.getByRole('button', { name: 'Start counting' })).toHaveCount(0);
  await checkPage(stock);
  await stock.goto('/team/stock');
  await expect(stock.getByRole('heading', { level: 1 })).toBeVisible();
  await stock.goto('/team/counts');
  await stock.getByRole('button', { name: 'Continue counting' }).click();
  await find.fill('E2E-SCN');
  await expect(amount).toHaveValue('7');
  await checkPage(stock);
  await stock.getByRole('button', { name: 'Delete count' }).click();
  await stock.getByRole('alertdialog').getByRole('button', { name: 'Delete count' }).click();
  await expect(stock.getByText('A count is not handed in yet')).toHaveCount(0);

  // Pressing again after a lost answer hands in the same count, not a second one.
  await stock.getByRole('button', { name: 'Start counting' }).click();
  await find.fill('E2E-SCN');
  await amount.fill('1');
  const sent: string[] = [];
  let lost = true;
  await stock.route('**/stock/counts', (r) => {
    if (r.request().method() !== 'POST') return r.fallback();
    sent.push(`${r.request().headers()['idempotency-key']} ${r.request().postData()}`);
    return lost ? r.abort() : r.continue();
  });
  const handIn = stock.getByRole('button', { name: 'Hand in count' });
  await handIn.click();
  // The app tries four times by itself, over some eight seconds.
  await expect.poll(() => sent.length, { timeout: 15_000 }).toBe(4);
  await expect(handIn).toBeEnabled();
  lost = false;
  await handIn.click();
  await expect(stock.getByText('Everything matches').first()).toBeVisible();
  expect(sent).toHaveLength(5);
  expect(new Set(sent).size).toBe(1);
  await expect(stock.getByRole('button', { name: 'Start counting' })).toBeVisible();
  await keeper.close();
});

test.describe('as manager', () => {
  test.use(as('manager'));
  test('a recalled lot leaves the usable stock at once', async ({ page }) => {
    const id = await newProduct('Serum tarik', 'E2E-RCL', 500);
    await page.goto(`/team/stock/${id}`);
    await expect(page.getByText('500 ml ready to use in this outlet')).toBeVisible();
    await page.getByRole('button', { name: 'Hold or recall' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByText('Recalled', { exact: true }).click();
    await sheet.getByLabel('Reason').fill('Surat penarikan dari pabrik');
    await checkPage(page);
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('0 ml ready to use in this outlet')).toBeVisible();
    await page.goto('/team/stock');
    await expect(page.getByText('Serum tarik').first()).toBeVisible();
    await checkPage(page);
  });
});

test('a recipe starts from the one of another service (TBL-074)', async ({ page }) => {
  const id = await newProduct('Krim resep', 'E2E-RCP', 1000);
  const who = await colleague('Rina Resep');
  const first = await ownService(who, 'Recipe source', 30);
  await ownService(who, 'Recipe copy', 30);
  const stock = await api('stock');
  await stock.post(`/v1/services/${first}/recipes`, { basedOn: 0, lines: [{ productId: id, qty: 50, stageKind: 'hands_on' }] });
  await enter(page, stock);
  await page.goto('/team/recipes');
  await page.getByRole('button', { name: 'Write recipe: Recipe copy' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Start from the recipe of another service').selectOption({ label: 'Recipe source' });
  await expect(sheet.getByLabel('Per visit')).toHaveValue('50');
  await expect(sheet.getByText('Products cost Rp5.000 by the recipe')).toBeVisible();
  await sheet.getByLabel('Per visit').fill('20');
  await expect(sheet.getByText('Products cost Rp2.000 by the recipe')).toBeVisible();
  await checkPage(page);
  await sheet.getByRole('button', { name: 'Save recipe' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole('button', { name: 'Change recipe: Recipe copy' })).toBeVisible();
});

test('a practitioner corrects what a service really used', async ({ page }) => {
  const id = await newProduct('Developer pakai', 'E2E-USE', 1000);
  await (await api('stock')).post(`/v1/services/${salon().service.brows}/recipes`, { basedOn: 0, lines: [{ productId: id, qty: 35, stageKind: 'hands_on' }] });
  const who = await colleague('Tari Bahan');
  const visit = await bookVisit('brows', who.staffId, 'Sari Bahan');
  await startVisit(who.api, visit);
  await enter(page, who.api);
  await page.goto(`/team/usage/${visit.id}`);
  await expect(page.getByText('Usually 35 ml')).toBeVisible();
  await page.getByLabel('Used', { exact: true }).fill('40');
  await page.getByLabel('Thrown away', { exact: true }).fill('5');
  await page.getByRole('button', { name: 'Save what was used' }).click();
  await expect(page.getByLabel('Why was it thrown away?')).toBeFocused();
  await expect(page.getByLabel('Why was it thrown away?')).toHaveAccessibleDescription('Fill this in.');
  await page.getByLabel('Why was it thrown away?').fill('Tersisa di mangkuk');
  await checkPage(page);
  await page.getByRole('button', { name: 'Save what was used' }).click();
  await expect(page.getByText('Recorded', { exact: true })).toBeVisible();
  const { lots } = await (await api('stock')).get(`${outlet()}/stock/products/${id}`);
  expect(lots[0].qty).toBe(955);
  await page.getByText('Add another product').click();
  await expect(page.getByLabel('Product', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'The visit' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Sari Bahan' })).toBeVisible();
});

test('a phone without a scanner reads barcodes with its camera, and says so when it may not (TBL-074)', async ({ browser }) => {
  await newProduct('Krim kamera', 'E2E-CAM', 1, { barcode: '012345678905', baseUnit: 'pc', packSize: 1 });
  const context = await browser.newContext({ ...as('stock'), viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await camera(page, '0012345678905');
  await page.goto('/team/counts');
  await page.getByRole('button', { name: 'Start counting' }).click();
  await page.getByRole('button', { name: 'Scan with the camera' }).click();
  // The device gives this 12-digit code with a zero in front. It is the same product.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByLabel('Lot E2E-CAM-A')).toBeFocused();
  expect(await page.evaluate(() => (window as unknown as { live(): number }).live())).toBe(0);
  await page.goto('/team/stock');
  await page.getByRole('button', { name: 'Scan with the camera' }).click();
  await expect(page.getByRole('heading', { name: 'Krim kamera' })).toBeVisible();

  const refused = await context.newPage();
  await camera(refused, null);
  await refused.goto('/team/stock');
  await refused.getByRole('button', { name: 'Scan with the camera' }).click();
  await expect(refused.getByText(/The camera may not be used here/)).toBeVisible();
  await checkPage(refused);
  await context.close();
});

test('a line that arrived complete is taken in with one tap (TBL-073)', async ({ browser }) => {
  const [stock, manager] = [await api('stock'), await api('manager')];
  const { id: supplierId } = await stock.post('/v1/stock/suppliers', { name: 'Toko Lengkap', contact: '', terms: '' });
  const a = await newProduct('Sampo lengkap', 'E2E-ALL', 0);
  const { id } = await stock.post(`${outlet()}/stock/orders`, { supplierId, note: '', lines: [{ productId: a, qty: 3000, cost: 300_000 }] });
  await manager.post(`${outlet()}/stock/orders/${id}/approve`, { version: 1 });
  const context = await browser.newContext({ ...as('stock'), viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto(`/team/purchases/${id}`);
  await page.getByRole('button', { name: 'Record a delivery' }).click();
  const box = page.getByRole('dialog');
  await box.getByLabel('Delivery note number').fill('SJ-ALL-1');
  await checkPage(page);
  await box.getByRole('button', { name: 'All of it arrived' }).click();
  await expect(box.getByLabel(/What arrived: full packs/)).toHaveValue('3');
  await expect(box.getByRole('button', { name: 'All of it arrived' })).toHaveCount(0);
  const lot = box.getByLabel('Lot number');
  if ((await lot.getAttribute('required')) !== null) await lot.fill('L-1');
  await checkPage(page);
  await box.getByRole('button', { name: 'Save what arrived' }).click();
  await expect(page.getByText('Complete', { exact: true }).first()).toBeVisible();
  await context.close();
});

test('the other outlet hears that stock is coming, and the sender takes a mistake back (TBL-074)', async ({ browser }) => {
  const id = await newProduct('Serum pindah', 'E2E-TRF', 3000);
  const stock = await api('stock');
  const lotId = (await stock.get(`${outlet()}/stock/products/${id}?limit=1`)).lots[0].id as string;
  const send = (qty: number) => stock.post(`${outlet()}/stock/transfers`, { toBranchId: salon().second, note: '', lines: [{ lotId, qty }] });
  await send(1000);
  const mine = await browser.newContext({ ...as('stock'), viewport: { width: 390, height: 844 } });
  const sender = await mine.newPage();
  await sender.goto('/team/transfers');
  const row = sender.getByRole('listitem').filter({ hasText: 'Serum pindah' });
  await row.getByRole('button', { name: 'Take back' }).click();
  await checkPage(sender);
  await sender.getByRole('alertdialog').getByRole('button', { name: 'Take back' }).click();
  await expect(row.getByText('Taken back', { exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Take back' })).toHaveCount(0);

  const there = await joins('Komang Gudang', `komang-${Date.now()}@example.test`, 'stock', salon().second);
  // The sender sees what the other outlet runs low on, and adds it with one tap.
  await there.api.put(`/v1/branches/${salon().second}/stock/products/${id}/reorder`, { qty: 1000 });
  await sender.getByRole('button', { name: 'Send stock' }).first().click();
  const form = sender.getByRole('dialog', { name: 'Send stock' });
  // With only two outlets the other one is chosen already. Other tests may have opened a third.
  await form.getByLabel('Send to').selectOption('');
  await form.getByRole('button', { name: 'Send stock' }).click();
  await expect(form.getByLabel('Send to')).toBeFocused();
  await expect(form.getByText('Add at least one product.')).toBeVisible();
  await form.getByLabel('Send to').selectOption(salon().second);
  await form.getByRole('button', { name: 'Add Serum pindah' }).click();
  await expect(form.getByRole('button', { name: 'Add Serum pindah' })).toHaveCount(0);
  await expect(form.getByRole('heading', { name: 'Serum pindah' })).toBeVisible();
  await checkPage(sender);
  await sender.keyboard.press('Escape');
  await send(2000);
  const other = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const receiver = await other.newPage();
  await enter(receiver, there.api);
  await receiver.goto('/team/transfers');
  await receiver.getByRole('button', { name: /^Notices/ }).click();
  await receiver
    .getByRole('dialog')
    .getByText(/Stock is on its way to/)
    .click();
  await expect(receiver.getByRole('dialog')).toHaveCount(0);
  await receiver.getByRole('listitem').filter({ hasText: 'Serum pindah' }).getByRole('button', { name: 'Receive transfer' }).click();
  const box = receiver.getByRole('dialog');
  await box.getByRole('button', { name: 'All of it arrived: Serum pindah' }).click();
  await expect(box.getByLabel(/What arrived: full packs/)).toHaveValue('2');
  await checkPage(receiver);
  await box.getByRole('button', { name: 'Save what arrived' }).click();
  await expect(receiver.getByText('All received')).toBeVisible();
  await mine.close();
  await other.close();
});

test('a product that the salon chooses to show stands on the website with its price', async ({ browser }) => {
  const id = await newProduct('Serum untuk situs', 'E2E-SITE', 60, { kind: 'retail', packSize: 50, price: 120_000 });
  const stock = await (await browser.newContext(as('stock'))).newPage();
  await stock.goto(`/team/stock/${id}`);
  await stock.getByRole('button', { name: 'Edit product' }).click();
  const form = stock.getByRole('dialog', { name: 'Edit product' });
  await form.getByLabel('Show on the website').check();
  await checkPage(stock);
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toBeHidden();

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 320, height: 640 } });
  const guest = await context.newPage();
  await guest.goto('/?branch=kemang');
  const line = guest.getByRole('region', { name: 'Products at the salon' }).getByRole('listitem').filter({ hasText: 'Serum untuk situs' });
  await expect(line).toContainText(/Rp\s?120\.000/);
  await expect(line).toContainText('50 ml');
  await expect(line).not.toContainText('out of stock');
  await checkPage(guest);
  await context.close();
  await stock.context().close();
});
