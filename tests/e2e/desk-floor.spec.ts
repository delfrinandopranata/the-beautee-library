import { at, book, day, member, messageFor, outlet, phone, seen } from './desk-scene.ts';
import { as, BASE, salon } from './env.ts';
import { colleague, doneVisit } from './finance-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use(as('desk'));
/** Run the scheduled work now, as the clock would every minute. */
const tick = async () => {
  for (let i = 0; i < 3; i++) await fetch(`${BASE}/cdn-cgi/handler/scheduled`);
};

test('reception books a new client at the desk (TBL-036)', async ({ page }) => {
  await page.goto(`/team/calendar/new?date=${day(15)}`);
  await checkPage(page);
  await page.getByRole('button', { name: 'Add a new client' }).click();
  await page.getByLabel('Name').fill('Nita Baru');
  await page.getByLabel('Phone number').fill(phone());
  await page.getByLabel('Service', { exact: true }).selectOption({ label: 'Haircut' });
  await page.getByText('Morning', { exact: true }).click();
  await page.getByText('10:00', { exact: true }).click();
  await page.getByLabel('Price and cancellation terms were explained and accepted').click();
  await checkPage(page);
  await page.getByRole('button', { name: 'Book the visit' }).click();
  await expect(page.getByRole('heading', { name: 'Nita Baru is booked' })).toBeVisible();
  await expect(page.getByLabel(/Link for Nita Baru/)).toHaveValue(/\/visit#/);
  await checkPage(page);
});

test('TBL-016 a new visit, a group and a walk-in lead to what is still missing', async ({ page }) => {
  await page.goto(`/team/calendar/new?date=${day(15)}`);
  await page.getByRole('button', { name: 'Book the visit' }).click();
  await expect(page.getByRole('heading', { name: 'Client', exact: true })).toBeFocused();
  await page.goto(`/team/calendar/group?date=${day(15)}`);
  await expect(page.getByText('Give the group a name.').first()).toBeVisible();
  await page.getByRole('button', { name: 'Check everyone’s time' }).click();
  await expect(page.getByRole('heading', { name: 'The group' })).toBeFocused();
  await page.goto('/team/arrivals');
  await page.getByRole('button', { name: 'Add a walk-in' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Add a walk-in' });
  await sheet.getByRole('button', { name: 'Give a number' }).click();
  await expect(sheet.getByLabel('Name')).toBeFocused();
  await expect(sheet.getByLabel('Name')).toHaveAccessibleDescription('Fill this in.');
  await checkPage(page);
});

test('TBL-036 on a phone the bar at the bottom leads through a new visit and books it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/team/calendar/new?date=${day(16)}`);
  const bar = page.locator('[data-dock]');
  const next = bar.getByRole('button', { name: 'Continue' });
  await expect(bar).toContainText('Choose a client');
  await page.getByRole('button', { name: 'Add a new client' }).click();
  await page.getByLabel('Name').fill('Lia Ponsel');
  await page.getByLabel('Phone number').fill(phone());
  await expect(bar).toContainText('Choose the services');
  await next.click();
  await expect(page.getByRole('heading', { name: 'Services', exact: true })).toBeFocused();
  await page.getByLabel('Service', { exact: true }).selectOption({ label: 'Haircut' });
  await expect(bar).toContainText('Choose a time');
  await next.click();
  const time = page.getByRole('heading', { name: 'Time', exact: true });
  await expect(time).toBeFocused();
  await expect(time).toBeInViewport();
  await page.getByRole('radiogroup', { name: 'Free times' }).getByRole('radio').last().click();
  await expect(bar).toContainText('Explain the price and terms first');
  await expect(bar).toContainText('Rp');
  await checkPage(page);
  await next.click();
  const terms = page.getByLabel('Price and cancellation terms were explained and accepted');
  await expect(terms).toBeInViewport({ ratio: 1 });
  await terms.click();
  await page.getByRole('button', { name: 'Book the visit' }).click();
  await expect(page.getByRole('heading', { name: 'Lia Ponsel is booked' })).toBeVisible();
});

test('TBL-015 with text at twice the size the bar of a new visit leaves most of the page free', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/team/calendar/new');
  await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
  const bar = page.locator('[data-dock]');
  await expect(bar).toBeVisible();
  expect((await bar.boundingBox())?.height).toBeLessThan(844 * 0.4);
  await checkPage(page);
});

test('a holiday on the third date is shown before saving, and the future moves without the past (TBL-039)', async ({ page }) => {
  const manager = await member('manager');
  await manager.post(`${outlet()}/closures`, { dateFrom: day(34), dateTo: day(34), reasonId: 'Libur', reasonEn: 'Holiday' });
  await page.goto(`/team/calendar/new?date=${day(20)}`);
  await page.getByRole('button', { name: 'Add a new client' }).click();
  await page.getByLabel('Name').fill('Mega Rutin');
  await page.getByLabel('Phone number').fill(phone());
  await page.getByLabel('Service', { exact: true }).selectOption({ label: 'Haircut' });
  await page.getByText('Morning', { exact: true }).click();
  await page.getByText('09:00', { exact: true }).click();
  await page.getByLabel('Repeat this visit').click();
  await page.getByLabel('Every').selectOption({ label: '1 week' });
  await page.getByLabel('For', { exact: true }).selectOption({ label: '4 visits' });
  await expect(page.getByText('The outlet is closed: Holiday')).toBeVisible();
  await checkPage(page);
  await page.getByLabel('Price and cancellation terms were explained and accepted').click();
  await page.getByRole('button', { name: 'Book 3 visits' }).click();
  await expect(page.getByRole('heading', { name: 'Mega Rutin is booked' })).toBeVisible();
  await expect(page.getByText(/Code /)).toHaveCount(3);

  // From the second visit on, everything starts an hour later. The first stays.
  await page.goto(`/team/calendar?date=${day(27)}&view=agenda`);
  await page.getByRole('button', { name: /Mega Rutin/ }).click();
  await page.getByRole('button', { name: 'Move this and later ones' }).click();
  const dialog = page.getByRole('dialog', { name: 'Move this and later ones' });
  await dialog.getByLabel('Start time').fill('10:00');
  await dialog.getByLabel('Reason').fill('Later shift');
  await dialog.getByRole('button', { name: 'Move 2 visits' }).click();
  await expect(page.getByText('Visits moved.')).toBeVisible();
  const list = async (n: number) =>
    (await (await member('desk')).get(`${outlet()}/calendar?from=${at(n, '00:00')}&to=${at(n + 1, '00:00')}`)).visits.find((v: { client: string }) => v.client === 'Mega Rutin');
  expect((await list(20)).starts).toBe(at(20, '09:00'));
  expect((await list(27)).starts).toBe(at(27, '10:00'));
  expect((await list(41)).starts).toBe(at(41, '10:00'));
});

test('the dates booked are the dates on screen, also when an older answer arrives last (TBL-039)', async ({ page }) => {
  // The first question, three visits every four weeks, is answered only after the later ones.
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  let late = false;
  await page.route('**/series/preview', async (route) => {
    const asked = route.request().postDataJSON() as { everyDays: number };
    const response = await route.fetch();
    if (asked.everyDays === 28) {
      await held;
      late = true;
    }
    await route.fulfill({ response }).catch(() => {});
  });
  await page.goto(`/team/calendar/new?date=${day(22)}`);
  await page.getByRole('button', { name: 'Add a new client' }).click();
  await page.getByLabel('Name').fill('Rara Ulang');
  await page.getByLabel('Phone number').fill(phone());
  await page.getByLabel('Service', { exact: true }).selectOption({ label: 'Haircut' });
  await page.getByText('Morning', { exact: true }).click();
  await page.getByText('09:00', { exact: true }).click();
  await page.getByLabel('Repeat this visit').click();
  await expect(page.getByText('Checking')).toBeVisible();
  await page.getByLabel('Every').selectOption({ label: '1 week' });
  await page.getByLabel('For', { exact: true }).selectOption({ label: '4 visits' });
  const dates = page.getByRole('checkbox', { name: /^Include/ });
  await expect(dates).toHaveCount(4);
  await dates.last().click();
  await dates.nth(2).click();
  await page.getByLabel('Price and cancellation terms were explained and accepted').click();
  await expect(page.getByRole('button', { name: 'Book 2 visits' })).toBeVisible();
  release();
  await expect.poll(() => late).toBe(true);
  await page.waitForTimeout(500);
  await expect(dates).toHaveCount(4);
  await expect(dates.last()).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Book 2 visits' })).toBeVisible();
});

test('a repeating visit goes on after its last date (TBL-039)', async ({ page }) => {
  const made = await (await member('desk')).post(`${outlet()}/series`, {
    selections: [{ serviceId: salon().service.cut, optionIds: [], staffId: null }],
    everyDays: 7,
    occurrences: [64, 71].map((n, index) => ({ index, start: at(n, '10:00') })),
    clientId: null,
    contact: { name: 'Wati Lanjut', phone: phone(), email: '', preference: 'whatsapp' },
    termsExplained: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/team/calendar?visit=${made.visits[0].id}`);
  await page.getByRole('button', { name: 'Add visits' }).click();
  const sheet = page.getByRole('dialog', { name: 'Add visits' });
  await expect(sheet.getByRole('checkbox', { name: /^Include/ })).toHaveCount(3);
  await sheet.getByLabel('How many more').selectOption({ label: '2 visits' });
  await expect(sheet.getByRole('checkbox', { name: /^Include/ })).toHaveCount(2);
  await expect(sheet.getByText(/^Rp.* each$/)).toBeVisible();
  await sheet.getByRole('button', { name: 'Book 2 visits' }).click();
  const terms = sheet.getByLabel('Price and cancellation terms were explained and accepted');
  await expect(terms).toBeFocused();
  await expect(terms).toHaveAccessibleDescription('Explain the price and terms first.');
  await terms.click();
  await checkPage(page);
  await sheet.getByRole('button', { name: 'Book 2 visits' }).click();
  await expect(page.getByText('Visits added.')).toBeVisible();
  const { visits } = await (await member('desk')).get(`${outlet()}/series/${made.seriesId}`);
  expect(visits.map((v: { starts: number }) => v.starts)).toEqual([64, 71, 78, 85].map((n) => at(n, '10:00')));
});

test('a group is checked together and booked together (TBL-040)', async ({ page }) => {
  await page.goto(`/team/calendar/group?date=${day(16)}`);
  await checkPage(page);
  await page.getByLabel('Group name').fill('Dewi’s wedding party');
  for (const [i, name] of ['Dewi Rias', 'Sari Rias'].entries()) {
    await page.getByRole('button', { name: 'Add a new client' }).first().click();
    await page.getByLabel('Name', { exact: true }).nth(i).fill(name);
    await page.getByLabel('Phone number').nth(i).fill(phone());
    await page.getByLabel('Service', { exact: true }).first().selectOption({ label: 'Haircut' });
  }
  await page.getByLabel('Price and cancellation terms were explained and accepted').click();
  await page.getByRole('button', { name: 'Check everyone’s time' }).click();
  await expect(page.getByText(/Everyone fits/)).toBeVisible();
  await checkPage(page);
  await page.getByRole('button', { name: 'Book for 2 guests' }).click();
  await expect(page.getByRole('heading', { name: /wedding party is booked/ })).toBeVisible();
  const link = new URL(await page.getByLabel('Link for the coordinator').inputValue());
  await page.goto(`${link.pathname}${link.hash}`);
  await expect(page.getByText('Sari Rias')).toBeVisible();
  await expect(page).not.toHaveURL(/#/);
  await checkPage(page);
});

test('TBL-040 on a phone the bar at the bottom leads through every guest of a group', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/team/calendar/group?date=${day(17)}`);
  const bar = page.locator('[data-dock]');
  const next = bar.getByRole('button', { name: 'Continue' });
  await expect(bar).toContainText('Give the group a name');
  await page.getByLabel('Group name').fill('Rombongan Ponsel');
  const date = page.getByLabel('Date', { exact: true });
  await date.fill('');
  await expect(bar).toContainText('Choose a date');
  await date.fill(day(17));
  for (const [i, name] of ['Ayu Ponsel', 'Bela Ponsel'].entries()) {
    await expect(bar).toContainText(`Guest ${i + 1}: Choose a client`);
    await next.click();
    await expect(page.getByRole('heading', { name: `Guest ${i + 1}`, exact: true })).toBeFocused();
    await page.getByRole('button', { name: 'Add a new client' }).first().click();
    await page.getByLabel('Name', { exact: true }).nth(i).fill(name);
    await page.getByLabel('Phone number').nth(i).fill(phone());
    await expect(bar).toContainText(`${name}: Choose the services`);
    await page.getByLabel('Service', { exact: true }).first().selectOption({ label: 'Haircut' });
  }
  await checkPage(page);
  await bar.getByRole('button', { name: 'Check everyone’s time' }).click();
  await expect(bar).toContainText('Explain the price and terms first');
  await expect(bar).toContainText('Rp');
  await next.click();
  const terms = page.getByLabel('Price and cancellation terms were explained and accepted');
  await expect(terms).toBeInViewport({ ratio: 1 });
  await terms.click();
  await checkPage(page);
  await page.getByRole('button', { name: 'Book for 2 guests' }).click();
  await expect(page.getByRole('heading', { name: 'Rombongan Ponsel is booked' })).toBeVisible();
});

test('someone else joins a group that is already booked (TBL-040)', async ({ page }) => {
  const guest = (name: string, start: number) => ({
    selections: [{ serviceId: salon().service.cut, optionIds: [], staffId: null }],
    start,
    clientId: null,
    contact: { name, phone: phone(), email: '', preference: 'whatsapp' },
  });
  const made = await (await member('desk')).post(`${outlet()}/parties`, {
    name: 'Arisan Melati',
    payer: 0,
    allowPartial: false,
    termsExplained: true,
    members: [guest('Rina Melati', at(48, '09:00')), guest('Susi Melati', at(48, '11:00'))],
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/team/calendar?visit=${made.visits[0].id}`);
  await page.getByRole('link', { name: 'Add a guest' }).click();
  await expect(page.getByRole('heading', { name: 'Add a guest to Arisan Melati' })).toBeVisible();
  await expect(page.getByText('Arisan Melati. Rina Melati pays for everyone.')).toBeVisible();
  await page.getByRole('button', { name: 'Add a new client' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Tuti Melati');
  await page.getByLabel('Phone number').fill(phone());
  await page.getByLabel('Service', { exact: true }).selectOption({ label: 'Haircut' });
  await page.getByLabel('Start time').fill('14:00');
  await page.locator('[data-dock]').getByRole('button', { name: 'Check everyone’s time' }).click();
  await page.getByLabel('Price and cancellation terms were explained and accepted').click();
  await checkPage(page);
  await page.getByRole('button', { name: 'Book for 1 guest' }).click();
  await expect(page.getByRole('heading', { name: 'Added to Arisan Melati' })).toBeVisible();
  await expect(page.getByLabel(/Link for Tuti Melati/)).toHaveValue(/\/visit#/);
  await checkPage(page);

  await page.goto(`/team/calendar?visit=${made.visits[0].id}`);
  await page.getByRole('button', { name: 'Cancel the group' }).click();
  const sheet = page.getByRole('dialog', { name: 'Cancel the group' });
  await expect(sheet.getByText('3 guests who have not come yet will be cancelled.')).toBeVisible();
  await expect(sheet.getByText('14:00 Tuti Melati')).toBeVisible();
  await checkPage(page);
  await sheet.getByRole('button', { name: 'Cancel 3 visits' }).click();
  await expect(page.getByText('Visits cancelled.')).toBeVisible();
  const after = await (await member('desk')).get(`${outlet()}/parties/${made.partyId}`);
  expect(after.visits.map((v: { state: string }) => v.state)).toEqual(['cancelled', 'cancelled', 'cancelled']);
});

test('walk-ins are called in order and seated once (TBL-045)', async ({ page, browser }) => {
  await page.goto('/team/arrivals');
  await checkPage(page);
  const numbers: string[] = [];
  for (const name of ['Tari Antre', 'Wulan Antre']) {
    await page.getByRole('button', { name: 'Add a walk-in' }).click();
    await page.getByLabel('Name', { exact: true }).fill(name);
    await page.getByLabel('Service', { exact: true }).selectOption({ label: 'Haircut' });
    // A guest seated now must not take a person whom another test has booked for the next quarter of an hour.
    await page.getByLabel('Practitioner').selectOption({ label: 'Rani' });
    await page.getByRole('button', { name: 'Give a number' }).click();
    await expect(page.getByText(`Number for ${name}`)).toBeVisible();
    numbers.push(await page.getByRole('status').locator('p').nth(1).innerText());
    await page.getByRole('button', { name: 'Close' }).last().click();
  }
  const board = await (await browser.newContext()).newPage();
  await board.goto(`${BASE}/queue/kemang`);
  await expect(board.getByText(numbers[1] ?? '', { exact: true })).toBeVisible();
  expect(await board.locator('body').innerText()).not.toMatch(/Tari|Wulan/);

  const row = (name: string) => page.getByRole('listitem').filter({ hasText: name });
  await row('Wulan Antre').getByRole('button', { name: 'Call', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Call Wulan Antre first?' })).toBeVisible();
  await checkPage(page);
  await page.keyboard.press('Escape');
  await row('Tari Antre').getByRole('button', { name: 'Call', exact: true }).click();
  await row('Tari Antre').getByRole('button', { name: 'Start the visit' }).click();
  const dialog = page.getByRole('dialog', { name: /Start Tari Antre/ });
  await dialog.getByLabel('Price and cancellation terms were explained and accepted').click();
  await checkPage(page);
  await dialog.getByRole('button', { name: 'Start the visit' }).click();
  await expect(page.getByText(/The visit has started/)).toBeVisible();
  await page.getByRole('button', { name: 'Open the visit' }).click();
  await expect(page.getByRole('dialog', { name: 'Tari Antre' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(row('Wulan Antre')).toBeVisible();
  await row('Wulan Antre')
    .getByRole('button', { name: /More actions/ })
    .click();
  await page.getByRole('menuitem', { name: 'Guest left' }).click();
  await expect(row('Wulan Antre')).toHaveCount(0);
});

test('a guest who walks in is joined to the client they already are (TBL-045, TBL-048)', async ({ page }) => {
  const who = await colleague('Tuti Pintu');
  const past = await doneVisit(who, 'Melati Pintu', 'brows');
  const { client } = await seen({ ...past, name: 'Melati Pintu', start: 0 });
  await page.goto('/team/arrivals');
  await page.getByRole('button', { name: 'Add a walk-in' }).click();
  const add = page.getByRole('dialog', { name: 'Add a walk-in' });
  await add.getByLabel('Name', { exact: true }).fill('Mel');
  // The number finds the client in whatever way it is written.
  await add.getByLabel(/^Phone/).fill(client.phone.replace('+62', '0'));
  await expect(add.getByText('This number is already on record. Is it the same person?')).toBeVisible();
  await checkPage(page);
  await add.getByRole('button', { name: /^Melati Pintu/ }).click();
  await expect(add.getByText('Brow shaping, by Tuti Pintu')).toBeVisible();
  await add.getByRole('button', { name: 'Same services' }).click();
  await expect(add.getByLabel('Practitioner')).toHaveValue(who.staffId);
  await checkPage(page);
  await add.getByRole('button', { name: 'Give a number' }).click();
  await expect(add.getByText('Number for Melati Pintu')).toBeVisible();
  await add.getByRole('button', { name: 'Close' }).last().click();

  const row = page.getByRole('listitem').filter({ hasText: 'Melati Pintu' });
  await row.getByRole('button', { name: /More actions/ }).click();
  await page.getByRole('menuitem', { name: 'Start the visit' }).click();
  const start = page.getByRole('dialog', { name: /Start Melati Pintu/ });
  await expect(start.getByRole('button', { name: 'Change client' })).toBeVisible();
  await start.getByLabel('Price and cancellation terms were explained and accepted').click();
  await checkPage(page);
  const [sent] = await Promise.all([
    page.waitForRequest((r) => r.url().endsWith('/start') && r.method() === 'POST'),
    start.getByRole('button', { name: 'Start the visit' }).click(),
  ]);
  expect(sent.postDataJSON().clientId).toBe(client.id);
  await expect(page.getByText(/The visit has started/)).toBeVisible();
});

test('a walk-in who shares a number is not taken for someone else, and is found by name too (TBL-045)', async ({ page }) => {
  const known = await book('Anggrek Pintu', at(6, '09:00'), 'cut', null);
  const { client } = await seen(known);
  await page.goto('/team/arrivals');
  await page.getByRole('button', { name: 'Add a walk-in' }).click();
  const add = page.getByRole('dialog', { name: 'Add a walk-in' });
  await add.getByLabel('Name', { exact: true }).fill('Anak Anggrek');
  await add.getByLabel(/^Phone/).fill(client.phone);
  await expect(add.getByRole('button', { name: /^Anggrek Pintu/ })).toBeVisible();
  await add.getByRole('button', { name: 'Give a number' }).click();
  // Until the number is there, the panel stays open on purpose.
  await expect(add.getByText('Number for Anak Anggrek')).toBeVisible();
  await add.getByRole('button', { name: 'Close' }).last().click();
  const row = page.getByRole('listitem').filter({ hasText: 'Anak Anggrek' });
  await row.getByRole('button', { name: /More actions/ }).click();
  await page.getByRole('menuitem', { name: 'Start the visit' }).click();
  const start = page.getByRole('dialog', { name: /Start Anak Anggrek/ });
  await expect(start.getByRole('button', { name: /^Anggrek Pintu/ })).toBeVisible();
  await expect(start.getByRole('button', { name: 'Change client' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await row.getByRole('button', { name: /More actions/ }).click();
  await page.getByRole('menuitem', { name: 'Guest left' }).click();
  await expect(row).toHaveCount(0);

  // Someone who only says their name is told that they have a booking.
  await page.getByRole('button', { name: 'Add a walk-in' }).click();
  await add.getByLabel('Name', { exact: true }).fill('Anggrek P');
  await add.getByRole('button', { name: 'This client has been here before' }).click();
  await add.getByRole('button', { name: /^Anggrek Pintu/ }).click();
  await expect(add.getByText('This client is already booked')).toBeVisible();
  await expect(add.getByRole('link', { name: /Haircut$/ })).toBeVisible();
});

test('early arrival needs only how the client was verified, and stays harmless twice (TBL-047)', async ({ page }) => {
  // Three hours ahead, or as late as a visit still ends today in Jakarta.
  const soon = Math.min(Math.ceil(Date.now() / 900_000) * 900 + 3 * 3600, at(0, '23:15'));
  test.skip(soon < Date.now() / 1000 + 1800, 'the day in Jakarta is almost over');
  const a = await book('Gita Awal', soon, 'brows', 'sinta');
  await page.goto('/team/arrivals');
  await page.getByLabel('Find a name or booking code').fill(a.code);
  await page.getByRole('button', { name: 'Check in' }).click();
  const verify = page.getByRole('dialog', { name: 'Make sure this is Gita Awal' });
  await checkPage(page);
  await verify.getByRole('button', { name: 'Booking code' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Gita Awal' }).getByText('Arrived')).toBeVisible();
  await (await member('desk')).post(`${outlet()}/visits/${a.id}/arrive`, { verified: 'code' });
  expect([(await seen(a)).state, (await seen(a)).starts]).toEqual(['arrived', soon]);
});

test('an offer goes to the first in line and is passed on by hand (TBL-038, TBL-044)', async ({ page, browser }) => {
  await page.goto('/team/waitlist');
  await checkPage(page);
  await page.getByRole('button', { name: 'Add to the waiting list' }).click();
  await page.getByRole('button', { name: 'Add to the list' }).click();
  const missing = page.getByRole('group', { name: 'Complete these parts first' });
  await expect(missing).toBeFocused();
  await expect(missing.getByRole('button')).toHaveText(['Client', 'Services', 'Permission to contact']);
  await checkPage(page);
  await missing.getByRole('button', { name: 'Services' }).click();
  await expect(page.getByLabel('Service', { exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Add a new client' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Citra Tunggu');
  await page.getByLabel('Phone number').fill('0812 3456 7890');
  await page.getByLabel('Service', { exact: true }).selectOption({ label: 'Brow shaping' });
  await page.getByLabel('Until').fill(day(18));
  await page.getByLabel('Could come from').fill(day(18));
  await checkPage(page);
  await page.getByLabel(/The client agrees to be contacted/).click();
  await page.getByRole('button', { name: 'Add to the list' }).click();
  const row = page.getByRole('listitem').filter({ hasText: 'Citra Tunggu' });
  await row.getByRole('button', { name: 'Offer a time' }).click();
  const dialog = page.getByRole('dialog', { name: 'Offer Citra Tunggu a time' });
  await dialog.getByText('Morning', { exact: true }).click();
  await dialog.getByText('10:00', { exact: true }).click();
  await checkPage(page);
  await dialog.getByRole('button', { name: 'Make the offer' }).click();
  await expect(row.getByText(/Offered until/)).toBeVisible();

  await tick();
  await page.goto('/team/messages');
  const message = page.getByRole('listitem').filter({ hasText: 'Citra Tunggu' });
  await checkPage(page);
  await message.getByRole('button', { name: 'Prepare the message' }).click();
  const compose = page.getByRole('dialog', { name: 'Message for Citra Tunggu' });
  const text = await compose.getByLabel('Message', { exact: true }).inputValue();
  expect(text).toMatch(/Citra Tunggu/);
  const href = (await compose.getByRole('link', { name: 'Open WhatsApp' }).getAttribute('href')) ?? '';
  expect(href).toContain('https://wa.me/6281234567890?text=');
  expect(decodeURIComponent(href)).toContain(text);
  await checkPage(page);
  await compose.getByRole('button', { name: 'Mark as passed on' }).click();
  await expect(message).toHaveCount(0);

  // The client answers on their own phone, without an account.
  const link = new URL(/https?:\/\/\S+/.exec(text)?.[0] ?? '');
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await context.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  const client = await context.newPage();
  await client.goto(`${BASE}${link.pathname}${link.hash}`);
  await expect(client.getByRole('heading', { name: 'A time is free for you' })).toBeVisible();
  await expect(client).not.toHaveURL(/#/);
  await checkPage(client);
  await client.getByLabel('I agree to this price and these terms').click();
  await client.getByRole('button', { name: 'Take this time' }).click();
  await expect(client.getByRole('heading', { name: 'Your visit is confirmed' })).toBeVisible();
  await context.close();
});

test('someone on the waiting list who says yes on the phone is booked from the list, and leaves it (TBL-038)', async ({ page }) => {
  const desk = await member('desk');
  const name = 'Yuni Setuju';
  await desk.post(`${outlet()}/waitlist`, {
    selections: [{ serviceId: salon().service.brows, optionIds: [], staffId: null }],
    dateFrom: day(37),
    dateTo: day(37),
    contact: { name, phone: phone(), email: '', preference: 'whatsapp' },
    contactOk: true,
  });
  await page.goto('/team/waitlist');
  const row = page.getByRole('listitem').filter({ hasText: name });
  const more = (item: string) =>
    row
      .getByRole('button', { name: `More actions for ${name}` })
      .click()
      .then(() => page.getByRole('menuitem', { name: item }).click());
  await more('Change the wishes');
  const change = page.getByRole('dialog', { name: `Change what ${name} waits for` });
  await change.getByLabel('Until').fill(day(38));
  await change.getByLabel('Could come from').fill(day(38));
  await checkPage(page);
  await change.getByRole('button', { name: 'Save' }).click();
  await expect(change).toHaveCount(0);
  await more('Book a visit');
  await expect(page.getByText(/From the waiting list/)).toBeVisible();
  await expect(page.getByLabel('Date', { exact: true })).toHaveValue(day(38));
  await page.getByText('Morning', { exact: true }).click();
  await page.getByText('11:00', { exact: true }).click();
  await page.getByLabel(/explained/).click();
  await checkPage(page);
  await page.getByRole('button', { name: 'Book the visit' }).click();
  await expect(page.getByRole('heading', { name: new RegExp(name) })).toBeVisible();
  await tick();
  await page.goto('/team/waitlist');
  await expect(page.getByRole('heading', { name: 'Waiting list' })).toBeVisible();
  await expect(row).toHaveCount(0);
});

test('a guest who is no longer waiting leaves the list from the offer (TBL-038)', async ({ browser }) => {
  const desk = await member('desk');
  const name = 'Tari Selesai';
  const { id } = await desk.post(`${outlet()}/waitlist`, {
    selections: [{ serviceId: salon().service.brows, optionIds: [], staffId: null }],
    dateFrom: day(19),
    dateTo: day(19),
    contact: { name, phone: phone(), email: '', preference: 'whatsapp' },
    contactOk: true,
  });
  const { slots } = await desk.get(`${outlet()}/waitlist/${id}/times?date=${day(19)}`);
  await desk.post(`${outlet()}/waitlist/${id}/offer`, { start: slots[0].start, version: 1, skipReason: 'agreed_by_phone' });
  await messageFor(name, 'waitlist_offer');
  const { items } = await desk.get(`${outlet()}/handoffs?shown=200`);
  const { link } = await desk.post(`${outlet()}/handoffs/${items.find((n: { client: string }) => n.client === name).id}/compose`, {});
  const context = await browser.newContext({ viewport: { width: 320, height: 700 }, baseURL: BASE });
  await context.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  const page = await context.newPage();
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'A time is free for you' })).toBeVisible();
  await page.getByRole('button', { name: 'I am no longer waiting, take me off the list' }).click();
  await checkPage(page);
  await page.getByRole('alertdialog').getByRole('button', { name: 'Leave the list' }).click();
  await expect(page.getByText('You are no longer on the waiting list.')).toBeInViewport();
  await expect(page.getByRole('button', { name: 'I am no longer waiting, take me off the list' })).toHaveCount(0);
  await checkPage(page);
  await context.close();
});

test('an offer moves the visit someone already has instead of booking a second one (TBL-038, TBL-043)', async ({ browser }) => {
  const desk = await member('desk');
  const name = 'Mira Maju';
  const visit = await book(name, at(55, '11:00'), 'brows', 'sinta');
  const { client } = await seen(visit);
  const { id } = await desk.post(`${outlet()}/waitlist`, {
    selections: [{ serviceId: salon().service.brows, optionIds: [], staffId: null }],
    dateFrom: day(35),
    dateTo: day(35),
    clientId: client.id,
    contactOk: true,
  });
  const { slots } = await desk.get(`${outlet()}/waitlist/${id}/times?date=${day(35)}`);
  await desk.post(`${outlet()}/waitlist/${id}/offer`, { start: slots[0].start, version: 1, skipReason: 'agreed_by_phone' });
  // On a phone everything that can be done with an offer stands on one line.
  const team = await browser.newContext({ ...as('desk'), viewport: { width: 390, height: 844 }, baseURL: BASE });
  await team.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  const list = await team.newPage();
  await list.goto('/team/waitlist');
  const row = list.getByRole('listitem').filter({ hasText: name });
  await expect(row.getByRole('link', { name: 'Client accepts' })).toBeVisible();
  const tops = await row.locator('button, a').evaluateAll((all) => all.map((e) => Math.round(e.getBoundingClientRect().top)));
  expect(tops).toHaveLength(3);
  expect(new Set(tops).size).toBe(1);
  await checkPage(list);
  await team.close();
  await messageFor(name, 'waitlist_offer');
  const { items } = await desk.get(`${outlet()}/handoffs?shown=200`);
  const { link } = await desk.post(`${outlet()}/handoffs/${items.find((n: { client: string; kind: string }) => n.client === name && n.kind === 'waitlist_offer').id}/compose`, {});
  const context = await browser.newContext({ viewport: { width: 320, height: 700 }, baseURL: BASE });
  await context.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  const page = await context.newPage();
  await page.goto(link);
  await expect(page.getByRole('heading', { name: 'You already have a visit' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Move that visit to this time' })).toBeChecked();
  await expect(page.getByText('The price and terms you agreed to stay the same.')).toBeVisible();
  await checkPage(page);
  // Booking both asks for the price and terms again.
  await page.getByRole('radio', { name: 'Keep that visit and book this time too' }).click();
  await page.getByRole('button', { name: 'Take this time' }).click();
  const agree = page.getByRole('checkbox', { name: /^I agree/ });
  await expect(agree).toBeFocused();
  await expect(agree).toHaveAccessibleDescription('Tick this to continue.');
  await checkPage(page);
  await page.getByRole('radio', { name: 'Move that visit to this time' }).click();
  await page.getByRole('button', { name: 'Take this time' }).click();
  await expect(page.getByRole('heading', { name: 'Your visit is confirmed' })).toBeVisible();
  await expect(page.getByText(visit.code)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy the link' })).toBeVisible();
  expect((await seen(visit)).starts).toBe(slots[0].start);
  await context.close();
});

test('the bell counts messages to pass on, and never leaves the outlet (TBL-044)', async ({ page }) => {
  await book('Lia Lonceng', at(17, '09:00'), 'brows', 'sinta');
  await messageFor('Lia Lonceng', 'visit_confirmed');
  await page.goto('/team/arrivals');
  await page.getByRole('button', { name: /^Notices/ }).click();
  await expect(page.getByText(/waiting to be passed on/)).toBeVisible();
  await checkPage(page);
  await page.getByRole('button', { name: 'Open messages' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Lia Lonceng' })).toBeVisible();
  expect(salon().branch).toBeTruthy();
});

test('with more than 99 messages the bell says what it shows', async ({ browser }) => {
  const page = await (await browser.newContext(as('desk'))).newPage();
  await page.route('**/handoffs/count', (r) => r.fulfill({ json: { waiting: 120 } }));
  await page.goto('/team/arrivals');
  await expect(page.getByRole('button', { name: /99\+/ })).toBeVisible();
  await checkPage(page);
  await page.context().close();
});
