import { at, book, day, outlet, phone } from './desk-scene.ts';
import { as, salon } from './env.ts';
import { bill, type Colleague, colleague, doneVisit, enter, pay, person } from './finance-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use({ ...as('desk'), viewport: { width: 390, height: 844 } });

let who: Colleague;
test.beforeAll(async () => {
  who = await colleague('Nila Lagi');
});

test('the next visit is booked from the paid bill, with the same service on the day it is due (TBL-036, TBL-061)', async ({ page }) => {
  const v = await doneVisit(who, 'Citra Lagi');
  const b = await bill([], { visitId: v.id });
  await page.goto(`/team/till/${b.id}`);
  await expect(page.getByRole('heading', { name: b.number })).toBeVisible();
  // First the bill is paid, then the next visit is offered.
  await expect(page.getByRole('link', { name: 'Book the next visit' })).toHaveCount(0);
  await pay(b.id, 'card');
  await page.reload();
  const next = page.getByRole('link', { name: 'Book the next visit' });
  await expect(next).toBeVisible();
  await checkPage(page);
  await next.click();
  await expect(page.getByText('on the day the client is due back')).toBeVisible();
  await expect(page.getByLabel('Practitioner')).toHaveValue(who.staffId);
  // A haircut is due again after five weeks.
  await expect(page.getByLabel('Date', { exact: true })).toHaveValue(new Date(Date.now() + (7 * 3600 + 35 * 86_400) * 1000).toISOString().slice(0, 10));
  await checkPage(page);
  const bar = page.locator('[data-dock]');
  await expect(bar).toContainText('Choose a time');
  await page.getByRole('radiogroup', { name: 'Free times' }).getByRole('radio').last().click();
  await page.getByLabel('Price and cancellation terms were explained and accepted').click();
  await bar.getByRole('button', { name: 'Book the visit' }).click();
  await expect(page.getByRole('heading', { name: 'Citra Lagi is booked' })).toBeVisible();
  // The next client starts with an empty page.
  await page.getByRole('button', { name: 'New visit' }).click();
  await expect(page.getByLabel('Service', { exact: true })).toBeVisible();
  await expect(page.getByText('The same services as')).toHaveCount(0);
});

test('booking again keeps every service, option and practitioner, for reception and for the client (TBL-036, TBL-043)', async ({ page, browser }) => {
  const desk = await person('desk');
  const { services } = await desk.get(`${outlet()}/desk/services`);
  const { service } = salon();
  const option = (en: string) => services.find((s: { id: string }) => s.id === service.colour).options.find((o: { name: { en: string } }) => o.name.en === en).id;
  const a = await desk.post(`${outlet()}/visits`, {
    selections: [
      { serviceId: service.colour, optionIds: [option('Long'), option('Gloss')], staffId: who.staffId },
      { serviceId: service.brows, optionIds: [], staffId: who.staffId },
    ],
    start: at(18, '09:00'),
    contact: { name: 'Rara Dua', phone: phone(), email: '', preference: 'whatsapp' },
    source: 'reception',
    termsExplained: true,
  });
  const seen = await desk.get(`${outlet()}/visits/${a.visitId}`);
  await desk.post(`${outlet()}/visits/${a.visitId}/close`, { reason: 'client', exempt: false, note: '', version: seen.version, acceptFee: 0 });

  await page.goto(`/team/calendar/new?again=${a.visitId}`);
  await expect(page.getByRole('radio', { name: /^Long/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /^Gloss/ })).toBeChecked();
  await expect(page.getByLabel('Practitioner')).toHaveCount(2);
  for (const n of [0, 1]) await expect(page.getByLabel('Practitioner').nth(n)).toHaveValue(who.staffId);
  // A cancelled visit gives no day to come back on, so the page starts today.
  await expect(page.getByLabel('Date', { exact: true })).toHaveValue(day(0));
  // Nothing was typed yet, so leaving asks nothing.
  await page.getByRole('link', { name: 'Back to the calendar' }).click();
  await expect(page.getByRole('heading', { name: 'Calendar', level: 1 })).toBeVisible();

  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
  await context.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  const guest = await context.newPage();
  await guest.goto(`/visit#${a.token}`);
  await guest.getByRole('link', { name: 'Book again' }).click();
  await expect(guest.getByRole('heading', { name: 'Choose your services' })).toBeVisible();
  await expect(guest.getByText('Rp1.040.000').filter({ visible: true }).first()).toBeVisible();
  await context.close();
});

test('reception writes to the client and opens their page from a visit (TBL-036, TBL-093)', async ({ page }) => {
  const a = await book('Wina Kontak', at(17, '13:00'), 'brows', 'mira');
  await page.goto(`/team/calendar?visit=${a.id}`);
  const panel = page.getByRole('dialog', { name: 'Wina Kontak' });
  await expect(panel.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', /^https:\/\/wa\.me\/6281\d+$/);
  await expect(panel.getByRole('link', { name: /^\+62/ })).toHaveAttribute('href', /^tel:\+62/);
  // It is still to come, so there is no next one to book yet.
  await expect(panel.getByRole('link', { name: 'Book the next visit' })).toHaveCount(0);
  await checkPage(page);
  await panel.getByRole('link', { name: 'Client page' }).click();
  await expect(page.getByRole('heading', { name: 'Wina Kontak', level: 1 })).toBeVisible();
});

test('the day sheet ticks who has arrived and who has paid (TBL-094)', async ({ page }) => {
  const paid = await doneVisit(who, 'Lina Lunas');
  const b = await bill([], { visitId: paid.id });
  await pay(b.id, 'card');
  await doneVisit(who, 'Mia Belum');
  await page.goto('/team/day-sheet');
  const row = (name: string) => page.getByRole('article', { name: 'Day sheet' }).getByRole('listitem').filter({ hasText: name });
  await expect(row('Lina Lunas')).toContainText('Arrived: YesPaid: Yes');
  await expect(row('Mia Belum')).toContainText('Arrived: YesPaid');
  await expect(row('Mia Belum')).not.toContainText('Paid: Yes');
  await checkPage(page);
});

test('a practitioner clocks in from their day and finds the next visit from an empty one (TBL-051, TBL-077)', async ({ browser }) => {
  const mine = await colleague('Oki Masuk');
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await enter(page, mine.api);
  const start = at(6, '10:00');
  await (await person('desk')).post(`${outlet()}/visits`, {
    selections: [{ serviceId: salon().service.brows, optionIds: [], staffId: mine.staffId }],
    start,
    contact: { name: 'Pita Nanti', phone: phone(), email: '', preference: 'whatsapp' },
    source: 'reception',
    termsExplained: true,
  });
  await page.goto('/team/my-day');
  await expect(page.getByText('No visits')).toBeVisible();
  const bar = page.getByRole('navigation', { name: 'Main menu' }).getByRole('link');
  expect(await bar.evaluateAll((all) => all.map((a) => a.getAttribute('href')))).toEqual(['/team/my-day', '/team/time', '/team/resets', '/team/stock']);
  await checkPage(page);
  const clock = page.getByRole('region', { name: 'My hours' });
  await clock.getByRole('button', { name: 'Clock in' }).click();
  await expect(clock).toHaveCount(0);
  await page.getByRole('button', { name: /^Next visit/ }).click();
  await expect(page.getByText('Pita Nanti')).toBeVisible();
  await page.getByRole('link', { name: 'My hours' }).click();
  await expect(page.getByText(/^At work since/)).toBeVisible();
  await context.close();
});

test('for a client who calls, the page shows what is booked already and takes last time over with one tap (TBL-036, TBL-048)', async ({ page }) => {
  const past = await doneVisit(who, 'Mega Telepon', 'brows');
  const { client } = await (await person('desk')).get(`${outlet()}/visits/${past.id}`);
  await page.goto(`/team/calendar/new?date=${day(18)}`);
  await page.getByLabel('Search for a client').fill('Mega Telepon');
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('button', { name: /^Mega Telepon/ }).click();
  await expect(page.getByText('This client is already booked')).toHaveCount(0);
  await expect(page.getByText(/^Last time, /)).toBeVisible();
  await expect(page.getByText('Brow shaping, by Nila Lagi')).toBeVisible();
  await checkPage(page);
  await page.getByRole('button', { name: 'Same services' }).click();
  await expect(page.getByLabel('Practitioner')).toHaveValue(who.staffId);
  await expect(page.getByText(/^Last time, /)).toHaveCount(0);
  // The day that was chosen stays, and the client's own language is taken over.
  await expect(page.getByLabel('Date', { exact: true })).toHaveValue(day(18));
  await expect(page.getByRole('radio', { name: client.locale === 'en' ? 'English' : 'Bahasa Indonesia' })).toBeChecked();
  await page.getByRole('radiogroup', { name: 'Free times' }).getByRole('radio').last().click();
  await page.getByLabel('Price and cancellation terms were explained and accepted').click();
  await page.locator('[data-dock]').getByRole('button', { name: 'Book the visit' }).click();
  await expect(page.getByRole('heading', { name: 'Mega Telepon is booked' })).toBeVisible();

  // The next caller at the desk is told about it before booking twice.
  await page.getByRole('button', { name: 'New visit' }).click();
  await page.getByLabel('Search for a client').fill('Mega Telepon');
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('button', { name: /^Mega Telepon/ }).click();
  await expect(page.getByText('This client is already booked')).toBeVisible();
  await checkPage(page);
  await page.getByRole('link', { name: /Brow shaping$/ }).click();
  await expect(page.getByRole('dialog').getByText('Mega Telepon').first()).toBeVisible();
});

test('writing down a new client with a number on record offers the client who has it, also on the waiting list (TBL-036, TBL-038)', async ({ page }) => {
  const a = await book('Kenanga Nomor', at(33, '09:00'), 'cut', null);
  const { client } = await (await person('desk')).get(`${outlet()}/visits/${a.id}`);
  await page.goto(`/team/calendar/new?date=${day(33)}`);
  await page.getByRole('button', { name: 'Add a new client' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Kenanga');
  await page.getByLabel(/^Phone/).fill(client.phone.replace('+62', '0'));
  const same = page.getByText('This number is already on record. Is it the same person?');
  await expect(same).toBeVisible();
  await checkPage(page);
  await page.getByRole('button', { name: /^Kenanga Nomor/ }).click();
  await expect(page.getByText('This client is already booked')).toBeVisible();
  // Another number of the same length belongs to nobody.
  await page.getByRole('button', { name: 'Change client' }).click();
  await page.getByRole('button', { name: 'Add a new client' }).click();
  await page.getByLabel(/^Phone/).fill(phone());
  await page.waitForResponse((r) => r.url().endsWith('/desk/find'));
  await expect(same).toHaveCount(0);

  await page.goto('/team/waitlist');
  await page.getByRole('button', { name: /^Add/ }).first().click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Add a new client' }).click();
  await sheet.getByLabel(/^Phone/).fill(client.phone);
  await sheet.getByRole('button', { name: /^Kenanga Nomor/ }).click();
  await expect(sheet.getByRole('button', { name: 'Change client' })).toBeVisible();
});
