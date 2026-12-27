import { messageFor } from './desk-scene.ts';
import { as, BASE } from './env.ts';
import { heldBooking, outlet, person } from './finance-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';

test('TBL-062: a client says the transfer was sent, and finance finds nothing', async ({ browser, viewport }, info) => {
  const h = await heldBooking('Laras Transfer', info.project.name === 'phone' ? 5 : 6);
  const mine = await browser.newContext({ viewport, baseURL: BASE });
  const page = await mine.newPage();
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  await page.goto(`/visit#${h.token}`);
  const send = page.getByRole('button', { name: 'I have sent the transfer' });
  await expect(send).toBeVisible();
  await checkPage(page);
  await send.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText(/The visit is not confirmed until the money is seen/)).toBeVisible();
  await expect(send).toHaveCount(0);
  await checkPage(page);

  const office = await browser.newContext({ ...as('desk'), viewport: { width: 320, height: 700 }, baseURL: BASE });
  const desk = await office.newPage();
  await desk.goto('/team/deposits');
  const row = desk.getByRole('listitem').filter({ hasText: h.code });
  await expect(row).toContainText('Client says it was sent');
  await checkPage(desk);
  await row.getByRole('button', { name: 'Nothing arrived' }).click();
  await desk.getByRole('alertdialog').getByRole('button', { name: 'Nothing arrived' }).click();
  await expect(row.getByRole('button', { name: 'Client says it was sent' })).toBeVisible();
  expect((await (await person('desk')).get(`${outlet()}/visits/${h.id}`)).state).toBe('held');
  await page.goto('about:blank');
  await page.goto(`/visit#${h.token}`);
  await expect(send).toBeVisible();
  await office.close();
  await mine.close();
});

test('TBL-062: a client sees how to pay the deposit, and takes the code and the account number along', async ({ browser, viewport }, info) => {
  const h = await heldBooking('Laras Bayar', info.project.name === 'phone' ? 12 : 13);
  const mine = await browser.newContext({ viewport, baseURL: BASE, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await mine.newPage();
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  // All tests share one outlet, so its payment settings are filled in on the way to this page only.
  const qris = '00020101021126180014ID.CO.QRIS.WWW5303360540105802ID6304ABCD';
  await page.route('**/v1/visit-link', async (route) => {
    const answer = await route.fetch();
    const visit = await answer.json();
    await route.fulfill({
      response: answer,
      json: { ...visit, deposit: { ...visit.deposit, ways: { qris, qrisName: 'The Beautee Library', bank: 'BCA 123 456 7890\nPT Beautee Library' } } },
    });
  });
  await page.goto(`/visit#${h.token}`);
  await expect(page.getByRole('img', { name: /QRIS code/ })).toBeVisible();
  await expect(page.getByText('PT Beautee Library')).toBeVisible();
  await checkPage(page);
  const copied = () => page.evaluate(() => navigator.clipboard.readText());
  await page.getByRole('button', { name: 'Copy the account number' }).click();
  await expect.poll(copied).toBe('1234567890');
  await page.getByRole('button', { name: 'Copy the amount' }).click();
  await expect.poll(copied).toBe(String(h.deposit));
  const [picture] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save the code as a picture' }).click()]);
  expect(picture.suggestedFilename()).toBe('qris.png');
  await expect(page.getByText('The picture was sent to your downloads.')).toBeVisible();
  await page.getByRole('button', { name: 'I have sent the transfer' }).click();
  await expect(page.getByText(/The visit is not confirmed until the money is seen/)).toBeVisible();
  await expect(page.getByRole('img', { name: /QRIS code/ })).toHaveCount(0);
  await mine.close();
});

test('TBL-062: reception reminds a guest who closed the page, and the link leads back to the payment', async ({ browser, viewport }, info) => {
  const name = `Laras Lupa ${info.project.name}`;
  await heldBooking(name, info.project.name === 'phone' ? 19 : 20);
  await messageFor(name, 'visit_awaiting_deposit');
  const office = await browser.newContext({ ...as('desk'), viewport, baseURL: BASE });
  const desk = await office.newPage();
  await desk.goto('/team/messages');
  const message = desk.getByRole('listitem').filter({ hasText: name });
  await expect(message).toContainText(/Deposit of .+ for .+, to pay before/);
  await checkPage(desk);
  await message.getByRole('button', { name: 'Prepare the message' }).click();
  const compose = desk.getByRole('dialog', { name: `Message for ${name}` });
  const text = await compose.getByLabel('Message', { exact: true }).inputValue();
  expect(text).not.toMatch(/[{}]/);
  await checkPage(desk);
  const link = new URL(/https?:\/\/\S+/.exec(text)?.[0] ?? '');
  const mine = await browser.newContext({ viewport, baseURL: BASE });
  const page = await mine.newPage();
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  await page.goto(`${link.pathname}${link.hash}`);
  await page.getByRole('button', { name: 'I have sent the transfer' }).click();
  await expect(page.getByText(/The visit is not confirmed until the money is seen/)).toBeVisible();
  // Nobody has to be reminded any more.
  await desk.reload();
  await expect(desk.getByRole('heading', { name: 'Messages' }).first()).toBeVisible();
  await expect(message).toHaveCount(0);
  await office.close();
  await mine.close();
});

test('TBL-062: a guest who cancels in time sees where the deposit is until it is back', async ({ browser, viewport }, info) => {
  const name = `Laras Kembali ${info.project.name}`;
  const h = await heldBooking(name, info.project.name === 'phone' ? 28 : 29);
  const desk = await person('desk');
  await desk.post(`${outlet()}/deposits/verify`, { visitId: h.id, channel: 'transfer', amount: h.deposit, reference: `BACK${h.code}`, seenInMerchantRecord: true });
  const mine = await browser.newContext({ viewport, baseURL: BASE });
  const page = await mine.newPage();
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  await page.goto(`/visit#${h.token}`);
  await page.getByRole('button', { name: 'Cancel the visit' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel the visit' }).click();
  await expect(page.getByText(/will be given back/)).toBeVisible();
  await checkPage(page);

  await desk.post(`${outlet()}/deposits/${h.id}/refund`, { kind: 'visit', reason: 'Cancelled in time' });
  const { refunds } = await desk.get(`${outlet()}/refunds`);
  const { id } = refunds.find((r: { code: string }) => r.code === h.code);
  await (await person('manager')).post(`${outlet()}/refunds/${id}/decide`, { approve: true });
  await desk.post(`${outlet()}/refunds/${id}/payout`, { sent: true, reference: `OUT${h.code}` });
  // The private link is not kept on the device, so it is opened again.
  await page.goto('about:blank');
  await page.goto(`/visit#${h.token}`);
  await expect(page.getByText(/has been given back/)).toBeVisible();
  await expect(page.getByText(/will be given back/)).toHaveCount(0);
  await checkPage(page);
  await mine.close();

  await messageFor(name, 'deposit_returned');
  const office = await browser.newContext({ ...as('desk'), viewport, baseURL: BASE });
  const messages = await office.newPage();
  await messages.goto('/team/messages');
  const message = messages.getByRole('listitem').filter({ hasText: name }).filter({ hasText: 'given back' });
  await message.getByRole('button', { name: 'Prepare the message' }).click();
  const text = await messages.getByRole('dialog').getByLabel('Message', { exact: true }).inputValue();
  expect(text).toContain(h.code);
  expect(text).not.toMatch(/[{}]|https?:/);
  await checkPage(messages);
  await office.close();
});
