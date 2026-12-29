import type { Page } from '@playwright/test';
import { at, book, day, member, onPhone, outlet, phone, seen } from './desk-scene.ts';
import { as, BASE, salon } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { Visitor } from './salon.ts';

const PASSWORD = 'melati di tepi kolam 9';
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.getItem('tbl.locale') ?? localStorage.setItem('tbl.locale', 'en'));
});
let n = 0;
async function register(page: Page, name: string): Promise<string> {
  const email = `klien${Date.now()}${++n}@client.test`;
  await page.goto('/account');
  await page.getByRole('tab', { name: 'Create an account' }).click();
  await page.getByLabel('Name', { exact: true }).fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Phone number').fill(phone());
  await page.getByLabel('New password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create an account' }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  return email;
}

/** A message on its way in or out is half transparent, so its contrast is read once it stands still. */
async function settled(page: Page) {
  await expect.poll(() => page.locator('[data-sonner-toast]').evaluateAll((l) => l.every((e) => getComputedStyle(e).opacity === '1'))).toBe(true);
}

test('a private link shows the visit, leaves the address bar, and moves it (TBL-043)', async ({ page }) => {
  const a = await book('Dewi Tautan', at(21, '09:00'), 'cut', 'rani');
  await page.goto(`/visit#${a.token}`);
  await expect(page.getByRole('heading', { name: 'Your visit is confirmed' })).toBeVisible();
  await expect(page).toHaveURL(/\/visit$/);
  await expect(page.getByText(`Booking code ${a.code}`)).toBeVisible();
  await checkPage(page);
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Add to calendar' }).click();
  expect((await file).suggestedFilename()).toMatch(/\.ics$/);

  await page.getByRole('button', { name: 'Change the time' }).click();
  const dialog = page.getByRole('dialog', { name: 'Change the time' });
  await dialog.getByLabel('Date').fill(day(22));
  await dialog.getByText('Afternoon', { exact: true }).click();
  await dialog.getByText('13:00', { exact: true }).click();
  await checkPage(page);
  await dialog.getByRole('button', { name: /^Move to/ }).click();
  await expect(page.getByText('Your visit was moved')).toBeVisible();
  const wanted = new Intl.DateTimeFormat('en-ID', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Jakarta' }).format(at(22, '13:00') * 1000);
  await expect(page.getByText(new RegExp(wanted.split(', ')[1] ?? ''))).toBeVisible();
  expect((await seen(a)).starts).toBe(at(22, '13:00'));
  await checkPage(page);

  // The used link opens nothing any more.
  await page.goto('/');
  await page.goto(`/visit#${a.token}`);
  await expect(page.getByRole('heading', { name: 'This link no longer works' })).toBeVisible();
  await checkPage(page);
  await page.goto('/');
  await page.goto('/visit');
  await expect(page.getByText('Open the link from your message again')).toBeVisible();
});

test('a guest pastes the private link in the app, which has no address bar on the home screen (TBL-043)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const a = await book('Dewi Tempel', at(21, '15:00'), 'brows', 'mira');
  await page.goto('/visits');
  const field = page.getByLabel('Private link');
  const open = page.getByRole('button', { name: 'Open the link' });
  await expect(open).toBeDisabled();
  await field.fill(`https://example.test/visit#${a.token.slice(1)}`);
  await open.click();
  await expect(page.getByText('This is not a complete private link.')).toBeVisible();
  await checkPage(page);
  // Only the page and the secret count, so a link never leads away from the salon.
  await field.fill(`https://example.test/visit#${a.token} `);
  await open.click();
  await expect(page.getByText(`Booking code ${a.code}`)).toBeVisible();
  expect(page.url()).toBe(`${BASE}/visit`);
  // After a reload the link is gone on purpose, and can be pasted right there.
  await page.reload();
  await expect(page.getByText('Open the link from your message again')).toBeVisible();
  await checkPage(page);
  await field.fill(a.token);
  await field.press('Enter');
  await expect(page.getByText(`Booking code ${a.code}`)).toBeVisible();
});

test('the cost of cancelling and the other way out come first (TBL-037, TBL-043)', async ({ page }) => {
  const a = await book('Dewi Batal', at(23, '09:00'), 'cut', 'rani');
  await page.goto(`/visit#${a.token}`);
  await page.getByRole('button', { name: 'Cancel the visit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cancel this visit?' });
  await expect(dialog.getByText('No cancellation fee')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Change the time' })).toBeVisible();
  // Saying why is up to the client.
  await expect(dialog.getByRole('radio', { name: 'Rather not say' })).toBeChecked();
  await dialog.getByRole('radio', { name: 'The time no longer suits' }).click();
  await checkPage(page);
  await dialog.getByRole('button', { name: 'Cancel the visit' }).click();
  await expect(page.getByRole('heading', { name: 'This visit was cancelled' })).toBeVisible();
  await settled(page);
  await expect(page.getByRole('link', { name: 'Book again' })).toHaveAttribute('href', /\/book\?branch=kemang&pick=svc_[^.]+\.st_/);
  await checkPage(page);
});

test('a visit waiting for its deposit says so (TBL-043)', async ({ page }) => {
  const s = salon();
  const guest = await new Visitor(BASE).open();
  const start = at(24, '09:00');
  const selections = [{ serviceId: s.service.balayage, optionIds: [], staffId: s.staff.rani }];
  const { quote } = await guest.post('/v1/availability', { branchId: s.branch, selections, date: day(24) });
  const hold = await guest.post('/v1/holds', { branchId: s.branch, quoteId: quote.id, offerId: `at_${start}` });
  const done = await guest.post('/v1/bookings', {
    holdId: hold.holdId,
    contact: { name: 'Intan Deposit', phone: phone(), email: '', preference: 'whatsapp' },
    policyId: quote.policyId,
    acceptTotal: quote.total,
  });
  await page.goto(`/visit#${done.token}`);
  await expect(page.getByRole('heading', { name: 'Waiting for your deposit' })).toBeVisible();
  await checkPage(page);
  // Someone who would rather have another time gives this one back, and it is free again for others.
  await page.getByRole('button', { name: 'Give this time back' }).click();
  const dialog = page.getByRole('dialog', { name: 'Give this time back?' });
  await expect(dialog.getByText('No cancellation fee')).toBeVisible();
  await checkPage(page);
  await dialog.getByRole('button', { name: 'Give this time back' }).click();
  await expect(page.getByRole('heading', { name: 'This visit was cancelled' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Book again' })).toBeVisible();
  const { slots } = await guest.post('/v1/availability', { branchId: s.branch, selections, date: day(24) });
  expect(slots.map((x: { start: number }) => x.start)).toContain(start);
});

test('a client moves to anyone who is free when their practitioner is full (TBL-037)', async ({ page }) => {
  const a = await book('Dewi Siapa', at(32, '09:00'), 'cut', 'rani');
  // This person is full on every day, so the salon's answer has no times.
  await page.route(/alternatives\?date=[^&]+$/, (r) => r.fulfill({ json: { timeZone: 'Asia/Jakarta', slots: [], next: [] } }));
  await page.goto(`/visit#${a.token}`);
  await page.getByRole('button', { name: 'Change the time' }).click();
  const dialog = page.getByRole('dialog', { name: 'Change the time' });
  await expect(dialog.getByRole('radio', { name: 'Rani' })).toBeChecked();
  await expect(dialog.getByText('Try another date, or choose anyone available.')).toBeVisible();
  await dialog.getByText('Anyone available', { exact: true }).click();
  await dialog.getByText('Afternoon', { exact: true }).click();
  await dialog.getByText('13:00', { exact: true }).click();
  await checkPage(page);
  await dialog.getByRole('button', { name: /^Move to/ }).click();
  await expect(page.getByText('Your visit was moved')).toBeVisible();
  expect((await seen(a)).starts).toBe(at(32, '13:00'));
});

test('an account starts empty, and history is added only by link or code (TBL-042)', async ({ page }) => {
  const a = await book('Sekar Lama', at(25, '09:00'), 'cut', 'rani');
  const b = await book('Sekar Kode', at(25, '11:00'), 'cut', 'rani');
  await page.goto('/visits');
  await checkPage(page);
  await register(page, 'Sekar Lama');
  await checkPage(page);
  await page.goto('/visits');
  await expect(page.getByText('Nothing coming up')).toBeVisible();
  await checkPage(page);
  await page.goto(`/visit#${a.token}`);
  await page.getByRole('button', { name: 'Keep in my account' }).click();
  await expect(page.getByText('Added to your account.')).toBeVisible();
  // The account names the next visit without opening the list.
  await page.goto('/account');
  await expect(page.getByRole('link', { name: 'My visits' })).toHaveText(/Next: \w{3}, .+, \d\d:\d\d, \w+/);
  await settled(page);
  await checkPage(page);

  const desk = await member('desk');
  const clientId = (await seen(b)).client.id;
  const { code } = await desk.post(`${outlet()}/clients/${clientId}/link-code`, { verified: true });
  await page.goto('/visits');
  await page.getByLabel('Link or code').fill(code);
  await page.getByRole('button', { name: 'Add to my account' }).click();
  await expect(page.getByRole('link', { name: /Haircut/ })).toHaveCount(2);
  await settled(page);
  await checkPage(page);
  await page
    .getByRole('link', { name: /Haircut/ })
    .first()
    .click();
  await expect(page.getByRole('heading', { name: 'Your visit is confirmed' })).toBeVisible();
});

test('preferences are saved by the client and cleared again (TBL-048)', async ({ page }) => {
  await register(page, 'Ratna Tenang');
  await page.getByRole('tab', { name: 'Preferences' }).click();
  await page.getByLabel('A quiet visit, please').click();
  await page.getByLabel(/Products and scents/).fill('No lavender');
  await checkPage(page);
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await expect(page.getByText('Saved')).toBeVisible();
  await page.reload();
  await expect(page.getByLabel(/Products and scents/)).toHaveValue('No lavender');
  await expect(page.getByLabel('A quiet visit, please')).toBeChecked();
  await page.getByRole('tab', { name: 'Security' }).click();
  await expect(page.getByText('This device')).toBeVisible();
  await checkPage(page);
  await page.goto('/account/notices');
  await expect(page.getByText('No messages yet')).toBeVisible();
  await checkPage(page);
});

test('a forgotten password is replaced with a code from reception (TBL-042)', async ({ page }) => {
  const email = await register(page, 'Wening Lupa');
  const me = await page.evaluate(async () => (await (await fetch('/v1/session')).json()).user.clientId as string);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('tab', { name: 'Sign in' })).toBeVisible();
  // Reception can only help someone whose record belongs to this outlet.
  const desk = await member('desk');
  await desk.post(`${outlet()}/visits`, {
    selections: [{ serviceId: salon().service.brows, optionIds: [], staffId: null }],
    start: at(26, '09:00'),
    clientId: me,
    source: 'reception',
    termsExplained: true,
  });
  const { code } = await desk.post(`${outlet()}/clients/${me}/reset-code`, { verified: true });
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  await checkPage(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Code from reception').fill(code);
  await page.getByLabel('New password').fill('kenanga merah pagi 31');
  await page.getByRole('button', { name: 'Save the new password' }).click();
  await expect(page.getByRole('heading', { name: 'Account' }).or(page.getByRole('heading', { name: 'Wening Lupa' }))).toBeVisible();
});

test('a guest joins the waiting list with permission (TBL-038)', async ({ page }) => {
  const s = salon();
  await page.goto(`/waitlist?branch=${s.branch}&service=${s.service.brows}&date=${day(27)}`);
  const missing = page.getByRole('group', { name: 'Complete these parts first' });
  await page.getByRole('button', { name: 'Join the list' }).click();
  await expect(missing).toBeFocused();
  await expect(missing.getByRole('button')).toHaveText(['Name', 'Phone number', 'Permission to contact']);
  await expect(page.getByText('Fill this in.')).toHaveCount(2);
  await checkPage(page);
  await missing.getByRole('button', { name: 'Name', exact: true }).click();
  await expect(page.getByLabel('Name', { exact: true })).toBeFocused();
  await page.getByLabel('Name', { exact: true }).fill('Puspa Tunggu');
  await page.getByLabel('Phone number').fill(phone());
  await page.getByRole('button', { name: 'Join the list' }).click();
  await expect(missing).toHaveCount(0);
  await expect(page.getByLabel('The salon may contact me about free times')).toBeFocused();
  await page.getByLabel('The salon may contact me about free times').click();
  await checkPage(page);
  await page.getByRole('button', { name: 'Join the list' }).click();
  await expect(page.getByRole('heading', { name: 'You are on the list' })).toBeVisible();
  await checkPage(page);
});

test('someone who chose several services waits for one time that fits them all (TBL-038)', async ({ page }) => {
  const s = salon();
  await page.goto(`/book?branch=kemang&pick=${s.service.brows}.&pick=${s.service.cut}.&date=${day(28)}&step=time`);
  await page.getByRole('link', { name: 'Join the waiting list' }).click();
  await expect(page.getByText('You wait for one time that fits all of these services.')).toBeVisible();
  await expect(page.getByLabel('Service', { exact: true })).toHaveCount(0);
  await page.getByLabel('Name', { exact: true }).fill('Puspa Berdua');
  await page.getByLabel('Phone number').fill(phone());
  await page.getByLabel('The salon may contact me about free times').click();
  await checkPage(page);
  await page.getByRole('button', { name: 'Join the list' }).click();
  await expect(page.getByRole('heading', { name: 'You are on the list' })).toBeVisible();
  const { items } = await (await member('desk')).get(`${outlet()}/waitlist`);
  const mine = items.filter((i: { client: string }) => i.client === 'Puspa Berdua').at(-1);
  expect(mine.services.map((x: { en: string }) => x.en)).toEqual(['Brow shaping', 'Haircut']);
});

test('a signed-in client waits once per service, and a visit they book opens in their account (TBL-038, TBL-043)', async ({ page }) => {
  const s = salon();
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page, 'Laras Sekali');
  await page.goto(`/book?branch=kemang&pick=${s.service.brows}.&date=${day(26)}&step=time`);
  // The list is offered while there are free times too, for someone whom none of them suits.
  await expect(page.getByText('No time that suits you?')).toBeVisible();
  const join = async () => {
    await page.getByRole('link', { name: 'Join the waiting list' }).click();
    await page.getByLabel('The salon may contact me about free times').click();
    await page.getByRole('button', { name: 'Join the list' }).click();
    await expect(page.getByRole('heading', { name: 'You are on the list' })).toBeVisible();
  };
  await join();
  await expect(page.getByText('You were already waiting for this service')).toHaveCount(0);
  await page.goBack();
  await join();
  await expect(page.getByText('You were already waiting for this service')).toBeVisible();
  await checkPage(page);
  await page.getByRole('link', { name: 'My visits' }).click();
  await expect(page.getByRole('button', { name: 'Leave the list' })).toHaveCount(1);
  // Other hours, in the same place in line.
  await page.getByRole('button', { name: 'Change days and hours' }).click();
  const change = page.getByRole('dialog', { name: 'Change days and hours' });
  await change.getByLabel('Time of day').selectOption({ label: 'Evening, from 17:00' });
  await checkPage(page);
  await change.getByRole('button', { name: 'Save' }).click();
  await expect(change).toHaveCount(0);
  await expect(page.getByRole('listitem').filter({ hasText: /Brow shaping.*evening/ })).toBeVisible();
  await checkPage(page);

  await page.goto(`/book?branch=kemang&pick=${s.service.brows}.&date=${day(26)}&step=time`);
  await page.getByText('Evening', { exact: true }).click();
  await page.getByText('19:30', { exact: true }).click();
  await page.getByRole('button', { name: 'Take 19:30' }).click();
  await page.getByRole('checkbox').first().click();
  await page.getByRole('button', { name: 'Confirm visit' }).click();
  await expect(page.getByRole('heading', { name: 'Your visit is confirmed' })).toBeVisible();
  await expect(page).toHaveURL(/\/visits\/[\w-]+$/);
  await expect(page.getByText('This page was opened with a private link')).toHaveCount(0);
  await checkPage(page);
});

test.describe('the assigned practitioner', () => {
  test.use(as('practitioner'));
  test('reads the client’s preferences before the visit (TBL-048)', async ({ page }) => {
    const a = await book('Ratna Aroma', at(1, onPhone() ? '17:00' : '20:00'), 'cut', 'rani');
    await (await member('desk')).put(`${outlet()}/visits/${a.id}/preferences`, { communication: 'Please face me when you speak', quiet: 'yes' });
    await page.goto(`/team/care/${a.id}`);
    await expect(page.getByText('Please face me when you speak').first()).toBeVisible();
  });
});
