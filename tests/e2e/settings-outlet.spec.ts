import { qr } from './camera.ts';
import { at, book, day } from './desk-scene.ts';
import { as, salon } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { Visitor } from './salon.ts';

test.use(as('owner'));

test('TBL-005 a new outlet is prepared step by step and then opened', async ({ page }) => {
  await page.goto('/team/outlet');
  await checkPage(page);
  await page.getByRole('button', { name: 'Add outlet' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add outlet' });
  await sheet.getByLabel('Outlet name').fill('Kota Damansara');
  await sheet.getByLabel('Time zone').selectOption('Asia/Kuala_Lumpur');
  await checkPage(page);
  await sheet.getByRole('button', { name: 'Add outlet' }).click();
  await expect(page.getByText('Clients cannot see this outlet yet')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open outlet' })).toBeDisabled();

  await page.getByRole('link', { name: 'Set up: Opening hours' }).click();
  await page.getByRole('switch', { name: 'Monday' }).click();
  await page.getByRole('switch', { name: 'Tuesday' }).click();
  await expect(page.getByLabel('Opens')).toHaveCount(2);
  await checkPage(page);
  await page.getByRole('button', { name: 'Save opening hours' }).click();
  await expect(page.getByText('Saved').first()).toBeVisible();

  await page.getByRole('tab', { name: 'Terms' }).click();
  await page.getByLabel('Late cancellation fee').fill('50');
  await page.getByLabel('Text in Indonesian').fill('Batal gratis sampai 24 jam sebelumnya.');
  await page.getByLabel('Text in English').fill('Cancel free until 24 hours before.');
  await checkPage(page);
  await page.getByRole('button', { name: 'Check before publishing' }).click();
  const ask = page.getByRole('alertdialog', { name: 'Publish these terms now?' });
  await expect(ask.getByText('After that, 50% of the price applies.')).toBeVisible();
  await checkPage(page);
  await ask.getByRole('button', { name: 'Publish terms' }).click();
  await expect(page.getByText('Cancelling is free until 24 hours before the start.')).toBeVisible();

  await page.getByRole('tab', { name: 'Contact' }).click();
  await page.getByLabel('Address', { exact: true }).fill('Jalan Contoh 1');
  await page.getByLabel('WhatsApp').fill('+60120000000');
  await checkPage(page);
  await page.getByRole('button', { name: 'Save contact details' }).click();
  await page.getByRole('tab', { name: 'Getting ready' }).click();
  await expect(page.getByText('Steps left before clients can book: 7.')).toBeVisible();
  // The app cannot see these two, so a person says who did it (TBL-099).
  await page.getByRole('button', { name: 'Confirm: Form and privacy wording checked' }).click();
  await page.getByRole('dialog').getByLabel('Who checked it?').fill('Ibu Ratna');
  await checkPage(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText(/^Ibu Ratna, noted /)).toBeVisible();
  await expect(page.getByText('Steps left before clients can book: 6.')).toBeVisible();
  await checkPage(page);
  await page.getByRole('button', { name: 'Open outlet' }).click();
  const open = page.getByRole('alertdialog', { name: 'Open Kota Damansara?' });
  await expect(open.getByText(/Not finished: Services and prices/)).toBeVisible();
  await open.getByRole('button', { name: 'Open outlet' }).click();
  await expect(page.getByText('Clients can see this outlet')).toBeVisible();
  // Put it away again so other tests see the outlets they know.
  await page.getByRole('button', { name: 'Close outlet' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Close outlet' }).click();
  await expect(page.getByText('This outlet is closed')).toBeVisible();
});

test('TBL-005 a holiday lists the visits that need a decision and closes only this outlet', async ({ page }) => {
  await book('Nira Libur', at(45, '11:00'), 'cut', 'rani');
  await page.goto('/team/outlet?tab=hours');
  await page.getByLabel('First closed day').fill(day(45));
  await page.getByLabel('Reason in Indonesian').fill('Libur Lebaran');
  await page.getByRole('button', { name: 'Close on certain dates' }).click();
  await expect(page.getByRole('link', { name: /11:00/ })).toBeVisible();
  await checkPage(page);
  const s = salon();
  const v = await new Visitor(s.base).open();
  const times = async (branchId: string) =>
    (await v.post('/v1/availability', { branchId, selections: [{ serviceId: s.service.cut, staffId: null, optionIds: [] }], date: day(45) })).slots.length;
  expect(await times(s.branch)).toBe(0);
  const closure = page.getByRole('list', { name: 'Holidays and closures' }).getByRole('listitem').filter({ hasText: 'Libur Lebaran' });
  await closure.getByRole('button', { name: 'Reopen' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Reopen' }).click();
  await expect(closure).toHaveCount(0);
  expect(await times(s.branch)).toBeGreaterThan(0);
});

test('TBL-010 switching online booking off stops new bookings and nothing else', async ({ page }) => {
  // At the second outlet, because other tests book at the first one all the time.
  await page.addInitScript((id) => localStorage.setItem('tbl.branch', id), salon().second);
  await page.goto('/team/outlet?tab=features');
  await expect(page.getByText('Ubud').filter({ visible: true }).first()).toBeVisible();
  await checkPage(page);
  const online = page.getByRole('switch', { name: 'Online booking' });
  await online.click();
  await expect(online).not.toBeChecked();
  await expect(page.getByRole('switch', { name: 'Outside services' })).toBeDisabled();
  await page.goto('/?branch=ubud');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: /Haircut/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Book a visit' })).toHaveCount(0);
  await page.goto('/team/outlet?tab=features');
  await online.click();
  await expect(online).toBeChecked();
});

test('TBL-030 tomorrow’s terms are shown as upcoming and today’s stay in force', async ({ page }) => {
  await page.goto('/team/outlet?tab=terms');
  await page.getByRole('button', { name: 'Change terms' }).click();
  await page.getByLabel('Free cancellation until').fill('48');
  await page.getByRole('radio', { name: 'On a date' }).click();
  await page.getByRole('button', { name: 'Check before publishing' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Publish terms' }).click();
  await expect(page.getByText('Not in force yet')).toBeVisible();
  const now = page.locator('section', { has: page.getByRole('heading', { name: 'Terms in force' }) });
  await expect(now.getByText('Cancelling is free until 24 hours before the start.')).toBeVisible();
  await page.goto('/team/outlet?tab=booking');
  await checkPage(page);
  await page.getByLabel('How far ahead').fill('');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Enter a number from 1 to 365.')).toBeVisible();
});

test('TBL-005 the sign for booking prints alone on one page, and its code opens the booking page', async ({ page, browser }) => {
  await page.goto('/team/outlet?tab=sign');
  const code = page.getByRole('img', { name: 'QR code for the booking page' });
  await expect(code).toBeVisible();
  await expect(page.getByText('Pindai untuk memesan').first()).toBeVisible();
  await checkPage(page);
  // The squares on the page are those of the address, with the margin of four around them.
  const address = `${new URL(page.url()).origin}/book?branch=kemang`;
  const dark = qr(address).flatMap((row, y) => [...row].flatMap((x, i) => (x === '1' ? [`M${i + 4} ${y + 4}h1v1h-1z`] : [])));
  expect(await code.locator('path').getAttribute('d')).toBe(dark.join(''));
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Save the code as a picture' }).click();
  expect((await download).suggestedFilename()).toBe('kemang-qr.png');
  await expect(page.getByText('The picture was sent to your downloads.')).toBeVisible();

  await page.setViewportSize({ width: 213, height: 640 });
  await checkPage(page);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('button', { name: 'Print' })).toBeHidden();
  await expect(page.locator('[data-sign-paper]')).toBeVisible();
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1);

  const guest = await browser.newPage({ storageState: { cookies: [], origins: [] } });
  await guest.goto(address);
  await expect(guest.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(guest).toHaveURL(/branch=kemang/);
  await guest.close();
});

test('questions that clients often ask are answered once, and clients read them on the home page', async ({ page, browser }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/team/outlet?tab=questions');
  await expect(page.getByText('No questions yet')).toBeVisible();
  const add = async (question: string, answer: string) => {
    await page.getByRole('button', { name: 'Add question' }).click();
    const form = page.getByRole('dialog', { name: 'Add question' });
    await form.getByLabel('Question, English').fill(question);
    await form.getByLabel('Answer, English').fill(answer);
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toBeHidden();
  };
  await page.getByRole('button', { name: 'Add question' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Write the answer.')).toBeVisible();
  await checkPage(page);
  await page.keyboard.press('Escape');
  await add('May children come along?', 'Yes, we have a corner with books.');
  await add('Where can I park?', 'Behind the building.');
  await page.getByRole('button', { name: 'Move Where can I park? up' }).click();
  const rows = page.getByRole('list', { name: 'Questions clients often ask' }).getByRole('listitem');
  await expect(rows.first()).toContainText('Where can I park?');
  await checkPage(page);

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
  const guest = await context.newPage();
  await guest.goto(`/?branch=kemang`);
  const park = guest.getByText('Where can I park?');
  await expect(guest.getByText('Behind the building.')).toBeHidden();
  await park.click();
  await expect(guest.getByText('Behind the building.')).toBeVisible();
  await checkPage(guest);
  await context.close();

  for (const name of ['Where can I park?', 'May children come along?']) {
    await page.getByRole('button', { name: `Remove: ${name}` }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByRole('button', { name: `Remove: ${name}` })).toBeHidden();
  }
});

test('a message on the website shows on the home page and while booking, and can be taken away', async ({ page, browser }) => {
  await page.goto('/team/outlet?tab=questions');
  await page.getByRole('button', { name: 'Save message' }).click();
  await expect(page.getByText('Write the message.')).toBeVisible();
  await page.getByLabel('Message, English').fill('We close at 15.00 on Thursday.');
  await page.getByRole('button', { name: 'Save message' }).click();
  await expect(page.getByText(/^Clients see this message until/)).toBeVisible();
  await checkPage(page);

  // The menu is kept for a minute in each browser, so every look is from a new one.
  const visit = async (path: string) =>
    (await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } })).newPage().then(async (p) => (await p.goto(path), p));
  for (const path of ['/?branch=kemang', '/book?branch=kemang']) {
    const guest = await visit(path);
    await expect(guest.getByText('We close at 15.00 on Thursday.')).toBeVisible();
    await checkPage(guest);
    await guest.context().close();
  }
  await page.getByRole('button', { name: 'Remove message' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove message' }).click();
  await expect(page.getByText(/^Clients see this message until/)).toBeHidden();
  const guest = await visit('/?branch=kemang');
  await expect(guest.getByRole('heading', { name: 'Opening hours' })).toBeVisible();
  await expect(guest.getByText('We close at 15.00 on Thursday.')).toBeHidden();
  await guest.context().close();
});
