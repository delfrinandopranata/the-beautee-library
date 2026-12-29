import type { Page } from '@playwright/test';
import { at, book, day, member, outlet, phone, seen } from './desk-scene.ts';
import { as, salon } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use(as('desk'));
const calendar = (n: number, view: string) => `/team/calendar?date=${day(n)}&view=${view}`;

test('a visit is moved with the keyboard alone, and a taken time loses nothing (TBL-014, TBL-036)', async ({ page }) => {
  const a = await book('Dewi Papan', at(8, '09:00'), 'cut', 'rani');
  await page.goto(calendar(8, 'day'));
  const card = page.locator(`[data-visit="${a.code}"]`).first();
  await expect(card).toBeVisible();
  // Tab from the filter into the schedule and on to the visit.
  await page.getByRole('button', { name: 'Filter', exact: true }).focus();
  for (let i = 0; i < 12 && !(await card.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab');
  await expect(card).toBeFocused();
  await page.keyboard.press('Enter');
  const move = page.getByRole('button', { name: 'Move', exact: true });
  await expect(move).toBeVisible();
  for (let i = 0; i < 12 && !(await move.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Move' });
  await expect(dialog.getByRole('radio', { name: '09:00' })).toBeChecked();
  await checkPage(page);
  // Nothing has changed yet, so there is nothing to move, and the reason is still empty.
  await dialog.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(dialog.getByRole('group', { name: 'Free times' })).toHaveAccessibleDescription('Choose another time, person or place.');
  await expect(dialog.getByLabel('Reason')).toHaveAccessibleDescription(/Fill this in\.$/);
  await checkPage(page);
  await dialog.getByRole('radio', { name: '09:00' }).focus();
  for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowRight', { delay: 40 });
  await expect(dialog.getByRole('radio', { name: '11:00' })).toBeChecked();
  await page.keyboard.press('Tab');
  await expect(dialog.getByLabel('Reason')).toBeFocused();
  await page.keyboard.type('Traffic jam');

  // Someone else takes that hour before the change is saved.
  await book('Laras Papan', at(8, '11:00'), 'cut', 'rani');
  await page.keyboard.press('Enter');
  await expect(dialog.getByText('That time was just taken')).toBeVisible();
  await expect(dialog.getByLabel('Reason')).toHaveValue('Traffic jam');
  await expect(dialog.getByLabel('Practitioner')).toHaveValue(salon().staff.rani);
  await expect(dialog.getByText('11:00 is not free.')).toBeVisible();
  expect((await seen(a)).starts).toBe(a.start);
  await checkPage(page);

  await dialog.getByRole('radiogroup', { name: 'Nearest free times' }).getByRole('radio').first().focus();
  await page.keyboard.press('Space');
  await dialog.getByLabel('Reason').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Visit moved.')).toBeVisible();
  const now = await seen(a);
  expect(now.starts).not.toBe(a.start);
  expect(now.items[0].staffId).toBe(salon().staff.rani);
});

test('a change made elsewhere is loaded without dropping the choices (TBL-036)', async ({ page }) => {
  const a = await book('Dewi Basi', at(9, '09:00'), 'cut', 'rani');
  await page.goto(`${calendar(9, 'agenda')}&visit=${a.id}`);
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Move' });
  await dialog.getByText('Afternoon', { exact: true }).click();
  await dialog.getByText('14:00', { exact: true }).click();
  await dialog.getByLabel('Reason').fill('Work call');
  await (await member('manager')).post(`${outlet()}/visits/${a.id}/move`, { start: at(9, '10:00'), version: (await seen(a)).version, reason: 'Other desk' });
  await dialog.getByRole('button', { name: /^Move to/ }).click();
  await expect(dialog.getByText('Someone else just changed this visit')).toBeVisible();
  await expect(dialog.getByLabel('Reason')).toHaveValue('Work call');
  await dialog.getByRole('button', { name: /14:00$/ }).click();
  await expect(page.getByText('Visit moved.')).toBeVisible();
  expect((await seen(a)).starts).toBe(at(9, '14:00'));
});

test('dragging opens the same move with the new time filled in (TBL-046)', async ({ page }) => {
  const a = await book('Sinta Geser', at(10, '09:00'), 'cut', 'rani');
  await page.goto(calendar(10, 'day'));
  const box = await page.locator(`[data-visit="${a.code}"]`).first().boundingBox();
  if (!box) throw new Error('no card');
  await page.mouse.move(box.x + 60, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x + 60, box.y + 50, { steps: 4 });
  // One hour is 75 pixels in the schedule.
  await page.mouse.move(box.x + 60, box.y + 87, { steps: 4 });
  await page.mouse.up();
  const dialog = page.getByRole('dialog', { name: 'Move' });
  await expect(dialog.getByRole('radio', { name: '10:00' })).toBeChecked();
  await dialog.getByLabel('Reason').fill('Dragged');
  await dialog.getByRole('button', { name: /^Move to/ }).click();
  await expect(page.getByText('Visit moved.')).toBeVisible();
  expect((await seen(a)).starts).toBe(at(10, '10:00'));
});

test('agenda, day and week show the same visits after a refresh, with the same filters (TBL-046)', async ({ page }) => {
  const codes = [(await book('Ayu Sama', at(11, '09:00'), 'cut', 'rani')).code, (await book('Bela Sama', at(11, '10:00'), 'manicure', 'sinta')).code].sort();
  const shown = async () => [...new Set(await page.locator('[data-visit]').evaluateAll((l) => l.map((e) => e.getAttribute('data-visit') ?? '')))].sort();
  for (const view of ['agenda', 'day']) {
    await page.goto(calendar(11, view));
    await expect(page.locator('[data-visit]').first()).toBeVisible();
    expect(await shown()).toEqual(codes);
    await checkPage(page);
    await page.reload();
    await expect(page.locator('[data-visit]').first()).toBeVisible();
    expect(await shown()).toEqual(codes);
  }
  await page.goto(calendar(11, 'week'));
  await expect(page.locator(`[data-visit="${codes[0]}"]`)).toBeVisible();
  expect(await shown()).toEqual(expect.arrayContaining(codes));
  await checkPage(page);
  await page.goto(calendar(11, 'agenda'));
  await page.getByRole('button', { name: 'Filter', exact: true }).click();
  await page.getByLabel('Practitioner', { exact: true }).selectOption({ label: 'Sinta' });
  await expect(page.locator('[data-visit]')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('[data-visit]')).toHaveCount(1);
  await page.getByRole('radio', { name: 'Day', exact: true }).click();
  expect(await shown()).toHaveLength(1);
});

test('reception finds a visit, shares its link, and sees the fee before cancelling (TBL-037)', async ({ page }) => {
  const a = await book('Rina Batal', at(12, '09:00'), 'cut', 'rani');
  await page.goto('/team/calendar');
  await page.getByRole('button', { name: 'Find', exact: true }).click();
  await page.getByLabel('Find a visit or client').fill(a.code);
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: /Rina Batal/ }).click();
  const drawer = page.getByRole('dialog', { name: 'Rina Batal' });
  await expect(drawer).toBeVisible();
  await checkPage(page);
  await drawer.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Private link' }).click();
  await page.getByRole('button', { name: 'Make a link' }).click();
  await expect(page.getByLabel(/Link for/)).toHaveValue(/\/visit#/);
  await page.keyboard.press('Escape');
  await drawer.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Cancel visit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cancel visit' });
  await expect(dialog.getByText('No fee')).toBeVisible();
  await checkPage(page);
  await dialog.getByRole('radio', { name: 'Personal reasons' }).click();
  await checkPage(page);
  await dialog.getByRole('button', { name: 'Cancel visit' }).click();
  await expect(page.getByText('Visit cancelled.')).toBeVisible();
  expect((await seen(a)).state).toBe('cancelled');
});

test.describe('as manager', () => {
  test.use(as('manager'));
  test('blocking a chair keeps the visit, flags it, and the manager decides (TBL-046)', async ({ page }) => {
    const a = await book('Tia Kursi', at(13, '09:00'), 'cut', 'rani', { pins: [salon().unit['Kursi 2']] });
    await page.goto(calendar(13, 'day'));
    await page.getByRole('button', { name: 'Block time' }).click();
    const dialog = page.getByRole('dialog', { name: 'Block time' });
    await dialog.getByLabel('Who or what').selectOption({ label: 'Kursi 2' });
    await dialog.getByLabel('From').fill('08:00');
    await dialog.getByLabel('Until').fill('12:00');
    await dialog.getByLabel('Reason').fill('Broken base');
    await checkPage(page);
    await dialog.getByRole('button', { name: 'Block this time' }).click();
    await expect(page.getByText(/1 visit now needs attention/)).toBeVisible();
    expect((await seen(a)).starts).toBe(a.start);
    await page.locator(`[data-visit="${a.code}"]`).first().click();
    const drawer = page.getByRole('dialog', { name: 'Tia Kursi' });
    await drawer.getByRole('button', { name: 'Keep as it is' }).click();
    await drawer.getByLabel('What was agreed?').fill('Chair is safe until noon');
    await drawer.getByRole('button', { name: 'Save the decision' }).click();
    await expect(page.getByText('The visit stays as it is.')).toBeVisible();
    await expect(drawer.getByRole('button', { name: 'Keep as it is' })).toHaveCount(0);
  });
});

test('visits that overlap in one lane stand side by side, and each can be opened (TBL-014)', async ({ page }) => {
  const a = await book('Ayu Sebelah', at(19, '09:00'), 'cut', 'rani');
  const b = await book('Bunga Sebelah', at(19, '13:00'), 'cut', 'rani');
  // A visit that ended early leaves its planned time on the calendar, and the next guest starts inside it.
  await page.route(/\/v1\/.*\/calendar\?/, async (route) => {
    const answer = await route.fetch();
    const body = await answer.json();
    const shift = b.start - at(19, '09:20');
    for (const x of [...body.visits.filter((v: { id: string }) => v.id === b.id), ...body.claims.filter((v: { visitId: string }) => v.visitId === b.id)]) {
      x.starts -= shift;
      x.ends -= shift;
    }
    await route.fulfill({ response: answer, json: body });
  });
  await page.goto(calendar(19, 'day'));
  const first = page.locator(`[data-visit="${a.code}"]`).first();
  const second = page.locator(`[data-visit="${b.code}"]`).first();
  await expect(second).toBeVisible();
  const [x, y] = [await first.boundingBox(), await second.boundingBox()];
  if (!x || !y) throw new Error('no card');
  expect(y.y).toBeLessThan(x.y + x.height);
  expect(x.x + x.width).toBeLessThanOrEqual(y.x);
  await checkPage(page);
  await second.click();
  await expect(page.getByRole('heading', { name: 'Bunga Sebelah' })).toBeVisible();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('leaving a half-filled new visit asks first, and staying keeps it (TBL-014)', async ({ page }) => {
  await page.goto('/team/calendar');
  await page.getByRole('link', { name: 'New visit' }).first().click();
  const back = page.getByRole('link', { name: 'Back to the calendar' });
  // Nothing was entered, so nothing is asked.
  await back.click();
  await expect(page.getByRole('heading', { level: 1, name: 'New visit' })).toHaveCount(0);
  await page.goBack();
  await page.getByLabel('Client request (optional)').fill('Window seat');
  await back.click();
  const ask = page.getByRole('alertdialog', { name: 'Leave without saving?' });
  await expect(ask).toBeVisible();
  await ask.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByLabel('Client request (optional)')).toHaveValue('Window seat');
  await page.goBack();
  await ask.getByRole('button', { name: 'Leave without saving' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'New visit' })).toHaveCount(0);
});

/** The free time that starts at a clock time in one person's column. One hour is 75 pixels, and the column starts at the first hour shown. */
async function free(page: Page, staff: 'rani' | 'sinta', hour: number) {
  const lane = page.locator(`[data-lane="${salon().staff[staff]}"]`);
  await expect(lane).toBeVisible();
  const first = Number(
    (
      await page
        .getByRole('region', { name: 'Schedule' })
        .getByText(/^\d\d:00$/)
        .first()
        .innerText()
    ).slice(0, 2),
  );
  return { lane, position: { x: 80, y: (hour - first) * 75 + 5 } };
}

test('a free time in the calendar starts a visit with that person, day and time (TBL-034, TBL-046)', async ({ page }) => {
  const other = await book('Ira Penuh', at(7, '10:00'), 'cut', 'rani');
  await page.goto(calendar(7, 'day'));
  await expect(page.locator(`[data-visit="${other.code}"]`).first()).toBeVisible();
  const { lane, position } = await free(page, 'rani', 14.25);
  await lane.hover({ position });
  await expect(page.locator('[data-spot]')).toHaveText('14:15');
  await checkPage(page);
  await lane.click({ position });
  await expect(page.getByRole('heading', { name: 'New visit' })).toBeVisible();
  await expect(page.getByText(/at 14:15, with Rani\. You can still change everything\./)).toBeVisible();

  // A service this person does not do goes to anyone, and says so.
  const add = page.getByLabel('Service', { exact: true });
  await add.selectOption(salon().service.manicure);
  await expect(page.getByText('Rani does not do this service.')).toBeVisible();
  await expect(page.getByLabel(/^Practitioner/)).toHaveValue('');
  await page.getByRole('button', { name: /^Remove/ }).click();
  await add.selectOption(salon().service.cut);
  await expect(page.getByLabel(/^Practitioner/)).toHaveValue(salon().staff.rani);
  await expect(page.getByRole('radio', { name: '14:15' })).toBeChecked();
  await checkPage(page);

  await page.getByRole('button', { name: 'Add a new client' }).click();
  await page.getByLabel(/^Name/).fill('Lala Kosong');
  await page.getByLabel(/phone/i).last().fill(phone());
  await page.getByRole('checkbox', { name: /^Price and cancellation terms/ }).check();
  await page.getByRole('button', { name: 'Book the visit' }).click();
  await expect(page.getByRole('heading', { name: /Lala Kosong/ })).toBeVisible();
  await page.getByRole('link', { name: 'See in the calendar' }).click();
  await expect(page.getByRole('button', { name: /Lala Kosong\s*14:15/ }).first()).toBeVisible();
});

test('nothing starts in the past or on a place, and leaving at once asks nothing (TBL-046)', async ({ page }) => {
  await page.goto(calendar(-1, 'day'));
  await expect(page.getByText('Press a free time')).toHaveCount(0);
  const past = await free(page, 'rani', 12);
  await past.lane.click({ position: past.position });
  await expect(page).toHaveURL(/calendar\?/);
  await page.goto(calendar(4, 'day'));
  const { lane, position } = await free(page, 'rani', 12);
  for (const unit of Object.values(salon().unit)) await expect(page.locator(`[data-lane="${unit}"]`)).toHaveCount(0);
  await lane.click({ position });
  await expect(page.getByText(/at 12:00, with Rani/)).toBeVisible();
  await page.getByRole('link', { name: 'Back to the calendar' }).click();
  await expect(page.getByRole('heading', { name: 'Calendar' })).toBeVisible();
});

test('on a touch screen the first tap shows the free time and the second takes it (TBL-046)', async ({ browser }) => {
  const context = await browser.newContext({ ...as('desk'), viewport: { width: 834, height: 1112 }, hasTouch: true });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  await page.goto(calendar(4, 'day'));
  const { lane, position } = await free(page, 'rani', 15);
  await lane.tap({ position });
  await expect(page.locator('[data-spot]')).toHaveText('15:00');
  await expect(page).toHaveURL(/calendar\?/);
  await lane.tap({ position });
  await expect(page.getByText(/at 15:00, with Rani/)).toBeVisible();
  await context.close();
});
