import { addDays, toLocal } from '../../packages/domain/src/index.ts';
import { type Colleague, colleague, enter } from './care-scene.ts';
import { member } from './desk-scene.ts';
import { as, BASE, salon } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { api, at, book, day, now } from './ops-helpers.ts';

const outlet = () => `/v1/branches/${salon().branch}`;
const weekStart = (date: string) => addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));

/** One run of the background work takes a part of the queue, which other tests fill as well. So it runs until this person has the news. */
const heard = (who: Colleague, kind: string) =>
  expect
    .poll(async () => {
      await fetch(`${BASE}/cdn-cgi/handler/scheduled`);
      return (await who.api.get('/v1/me/notices?limit=50')).items.some((n: { kind: string }) => n.kind === kind);
    })
    .toBe(true);

test('leave is asked for, approved by a manager and its visit goes to someone else', async ({ page, browser }) => {
  const away = await colleague('Lina Cuti');
  const other = await colleague('Wulan Ganti');
  const visit = await book(at(21, '10:00'), 'cut', away.staffId, 'Dewi Kartika');
  await heard(away, 'team_visit_new');
  await enter(page, away.api);
  await page.goto('/team/time');
  await page.getByRole('button', { name: 'Ask for leave' }).click();
  const ask = page.getByRole('dialog');
  await ask.getByLabel('First day').fill(day(21));
  await checkPage(page);
  await ask.getByRole('button', { name: 'Ask for leave' }).click();
  await expect(page.getByText('Waiting', { exact: true })).toBeVisible();

  const boss = await browser.newContext(as('manager'));
  const manager = await boss.newPage();
  await manager.goto('/team');
  await manager.getByRole('button', { name: /^Notices/ }).click();
  await manager
    .getByRole('dialog')
    .getByRole('button', { name: /Lina Cuti asks for leave: / })
    .click();
  await expect(manager).toHaveURL(/\/team\/attendance$/);
  await manager.getByRole('listitem').filter({ hasText: 'Lina Cuti asks for leave' }).getByRole('button', { name: 'Answer' }).click();
  await expect(manager.getByRole('dialog').getByText('1 visit needs a decision')).toBeVisible();
  await expect(manager.getByRole('dialog').getByRole('heading', { name: 'Also away on those days' })).toBeVisible();
  await checkPage(manager);
  await manager.getByRole('dialog').getByRole('button', { name: 'Approve leave' }).click();
  await expect(manager.getByRole('dialog')).toHaveCount(0);

  const front = await browser.newContext(as('desk'));
  const desk = await front.newPage();
  await desk.goto('/team/reassign');
  const row = desk.getByRole('listitem').filter({ hasText: 'With Lina Cuti' });
  await expect(row).toContainText('On leave');
  await checkPage(desk);
  await expect(row.getByRole('link', { name: 'Open visit' })).toHaveAttribute('href', `/team/calendar?visit=${visit}`);
  await row.getByRole('button', { name: 'Choose someone else' }).click();
  await desk.getByRole('dialog').getByText('Wulan Ganti').click();
  await desk.getByRole('dialog').getByRole('button', { name: 'Give to this person' }).click();
  await expect(row).toHaveCount(0);
  // The one who takes the visit over is told, and so is the one who gave it away.
  await heard(other, 'team_visit_new');
  await heard(away, 'team_visit_given');
  const taker = await browser.newPage();
  await enter(taker, other.api);
  await taker.goto('/team');
  await taker.getByRole('button', { name: /^Notices/ }).click();
  await expect(taker.getByRole('dialog').getByText(/Dewi Kartika is booked with you for /)).toBeVisible();
  await taker.context().close();

  // Taking the leave back asks first, and the person hears about it.
  const coming = manager.getByRole('listitem').filter({ has: manager.getByRole('button', { name: 'Cancel leave of Lina Cuti' }) });
  await coming.getByRole('button', { name: 'Cancel leave of Lina Cuti' }).click();
  const sure = manager.getByRole('alertdialog');
  await expect(sure).toContainText('Clients can book Lina Cuti again on those days.');
  await checkPage(manager);
  await sure.getByRole('button', { name: 'Cancel leave', exact: true }).click();
  await expect(coming).toHaveCount(0);
  await page.reload();
  await page.getByRole('button', { name: /^Notices/ }).click();
  await expect(page.getByRole('dialog').getByText(/^(New )?Your leave was cancelled: /)).toBeVisible();
  await expect(page.getByRole('dialog').getByText(/is now with someone else/)).toBeVisible();
  await boss.close();
  await front.close();
});

test('TBL-031: someone sees their own coming shifts, and a changed day leads to its week', async ({ page }) => {
  const who = await colleague('Sari Jadwal');
  await enter(page, who.api);
  await page.goto('/team/time');
  const shifts = page.getByRole('list', { name: 'My shifts' });
  await expect(shifts.getByRole('listitem')).toHaveCount(7);
  await expect(shifts).toContainText('Today');
  await (await member('owner')).post(`${outlet()}/team/${who.staffId}/exceptions`, { date: day(9), entries: [{ kind: 'work', starts: 660, ends: 900 }] });
  await page.reload();
  await page.getByRole('button', { name: /^Notices/ }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Your hours changed: / })
    .click();
  await expect(page).toHaveURL(new RegExp(`week=${day(9)}`));
  const row = shifts.getByRole('listitem').filter({ hasText: 'this day only' });
  await expect(row).toContainText('11:00–15:00');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Add 4 weeks to calendar' }).click();
  expect((await download).suggestedFilename()).toMatch(/^shifts-\d{4}-\d\d-\d\d\.ics$/);
  await expect(page.getByText('The calendar file was sent to this device')).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByText('The calendar file was sent to this device').scrollIntoViewIfNeeded();
  await checkPage(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await checkPage(page);
});

test('clocking in, correcting the entry and clocking out', async ({ page, browser }) => {
  const who = await colleague('Yuni Jam');
  await enter(page, who.api);
  await page.goto('/team/time');
  await page.getByRole('button', { name: 'Clock in' }).click();
  await expect(page.getByText(/^At work since/)).toBeVisible();
  await page.getByRole('button', { name: /^Correct .* Clocked in$/ }).click();
  const form = page.getByRole('dialog');
  await form.getByLabel('Date').fill(day(-1));
  await form.getByLabel('Time').fill('23:30');
  await form.getByLabel('Reason').fill('Lupa menekan tombol');
  await form.getByRole('button', { name: 'Ask for the correction' }).click();
  await expect(page.getByText(/^Change to: Clocked in/)).toBeVisible();

  const boss = await browser.newContext(as('manager'));
  const manager = await boss.newPage();
  await manager.goto('/team/attendance');
  await manager
    .getByRole('listitem')
    .filter({ hasText: 'Yuni Jam' })
    .getByRole('button', { name: /Accept/ })
    .click();
  await expect(manager.getByRole('listitem').filter({ hasText: 'Lupa menekan tombol' })).toHaveCount(0);
  await page.reload();
  // The first entry stays readable next to the corrected time.
  await expect(page.getByText(/Now reads/)).toBeVisible();
  await page.getByRole('button', { name: 'Clock out' }).click();
  await expect(page.getByText('You are not clocked in')).toBeVisible();
  await checkPage(page);
  await boss.close();
});

test.describe('as manager', () => {
  test.use(as('manager'));

  test('TBL-077: who still has to be checked comes first, and the chosen dates stay', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const who = await colleague('Zahra Lembur');
    const second = await colleague('Zaki Berikut');
    const boss = await api('manager');
    const sunday = addDays(weekStart(day(0)), -1);
    const back = (Date.parse(sunday) - Date.parse(day(0))) / 86_400_000;
    for (const [kind, time] of [
      ['in', '09:00'],
      ['out', '12:00'],
    ] as const) {
      for (const one of [who, second]) {
        const r = await one.api.post(`${outlet()}/clock/requests`, { action: 'add', kind, at: at(back, time), reason: 'Lupa' });
        await boss.post(`${outlet()}/clock/requests/${r.id}/decide`, { approve: true });
      }
    }
    await page.goto('/team/attendance');
    const sheets = page.getByRole('list', { name: 'Timesheets' }).getByRole('button');
    const row = sheets.filter({ hasText: 'Zahra Lembur' });
    await expect(row).toContainText('3 h over 1 day');
    await expect(page.getByText(/still to check$/)).toBeVisible();
    // Nobody without hours stands above someone with hours, although the name comes last in the alphabet.
    const all = await sheets.allInnerTexts();
    expect(all.findIndex((x) => x.includes('Zahra Lembur'))).toBeLessThan(all.findIndex((x) => x.includes('No hours')));
    await checkPage(page);
    await page.getByLabel('From').fill(sunday);
    await expect(page).toHaveURL(new RegExp(`from=${sunday}`));
    await row.click();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /^Approve 3 h/ })
      .click();
    await expect(row).toContainText('Approved');
    // A mistake found later is corrected after the approval is taken back.
    await row.click();
    const sheet = page.getByRole('dialog', { name: 'Zahra Lembur' });
    await sheet.getByRole('button', { name: 'Take back the approval' }).click();
    await checkPage(page);
    await page.getByRole('alertdialog').getByRole('button', { name: 'Take back the approval' }).click();
    await expect(sheet.getByRole('button', { name: /^Correct/ }).first()).toBeVisible();
    await checkPage(page);
    // The next person whose hours can be approved follows at once.
    await sheet.getByRole('button', { name: 'Approve and open the next' }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByRole('dialog').getByRole('heading', { name: 'Clock entries' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(row).toContainText('Approved');
    await page.goto('/team/roster');
    await page.goBack();
    await expect(page.getByLabel('From')).toHaveValue(sunday);

    await page.goto('/team/roster');
    await page.getByRole('button', { name: 'Next week' }).click();
    await expect(page).toHaveURL(/week=/);
    await expect(page.getByRole('button', { name: 'This week' })).toBeVisible();
    const week = await page.getByRole('heading', { level: 2 }).first().innerText();
    await page.goto('/team/people');
    await page.goBack();
    await expect(page.getByRole('heading', { level: 2 }).first()).toHaveText(week);
  });

  test('a day off in the roster flags the visit it uncovers', async ({ page }) => {
    const who = await colleague('Citra Jadwal');
    await book(at(22, '10:00'), 'cut', who.staffId, 'Maya Putri');
    await page.goto('/team/roster');
    await expect(page.getByRole('table')).toBeVisible();
    await checkPage(page);
    const weeks = (Date.parse(weekStart(day(22))) - Date.parse(weekStart(day(0)))) / 604_800_000;
    for (let i = 0; i < weeks; i++) await page.getByRole('button', { name: 'Next week' }).click();
    const weekday = (new Date(`${day(22)}T00:00:00Z`).getUTCDay() + 6) % 7;
    await page
      .getByRole('button', { name: /Change Citra Jadwal/ })
      .nth(weekday)
      .click();
    const sheet = page.getByRole('dialog');
    await sheet.getByText('Day off', { exact: true }).click();
    await checkPage(page);
    await sheet.getByRole('button', { name: 'Save this day' }).click();
    await expect(page.getByText('1 visit needs a decision')).toBeVisible();
    await expect(page.getByRole('button', { name: /Change Citra Jadwal/ }).nth(weekday)).toContainText('this day only');
  });

  test('TBL-016 a day without hours says what it still needs', async ({ page }) => {
    await colleague('Wening Kosong');
    await page.goto(`/team/roster?week=${weekStart(day(24))}&day=${day(24)}`);
    await page
      .getByRole('button', { name: /^(Change|Edit:) Wening Kosong/ })
      .first()
      .click();
    const sheet = page.getByRole('dialog');
    await sheet.getByRole('radio', { name: 'Working', exact: true }).click();
    for (const remove of await sheet.getByRole('button', { name: /^Remove/ }).all()) await remove.click();
    await sheet.getByRole('button', { name: 'Save this day' }).click();
    await expect(sheet.getByRole('group', { name: 'Hours of this day' })).toHaveAccessibleDescription('Add a shift, or choose a day off.');
    await expect(sheet.getByRole('button', { name: 'Add a shift' })).toBeFocused();
    await checkPage(page);
  });
  test('TBL-031: days with the same hours share one line in the usual week', async ({ page }) => {
    const who = await colleague('Sinar Minggu');
    const owner = await member('owner');
    const work = (weekday: number, starts: number, ends: number) => ({ weekday, kind: 'work', starts, ends });
    await page.goto(`/team/people/${who.staffId}`);
    const line = (days: string) => page.getByRole('term').filter({ hasText: new RegExp(`^${days}$`) });
    await expect(line('Every day')).toBeVisible();
    await owner.put(`${outlet()}/team/${who.staffId}/roster`, { from: day(0), rules: [...[1, 2, 3, 4].map((d) => work(d, 540, 1080)), work(5, 600, 900)] });
    await page.reload();
    await expect(line('Monday–Thursday')).toBeVisible();
    await expect(line('Friday')).toBeVisible();
    await expect(line('Saturday–Sunday')).toBeVisible();
    await checkPage(page);
  });
  test('the week is printed for the staff room, without what is private (TBL-031)', async ({ page }) => {
    const one = await colleague('Rara Dinding');
    const date = day(24);
    await (await member('manager')).post(`${outlet()}/team/${one.staffId}/exceptions`, { date, entries: [{ kind: 'work', starts: 615, ends: 855 }] });
    await page.goto(`/team/roster?week=${weekStart(date)}`);
    await expect(page.getByRole('button', { name: 'Print the week' })).toBeVisible();
    const paper = page.locator('[data-roster-paper]');
    await expect(paper).toBeHidden();
    await page.emulateMedia({ media: 'print' });
    await expect(paper).toBeVisible();
    await expect(page.getByRole('button', { name: 'Print the week' })).toBeHidden();
    const row = paper.locator('tbody tr').filter({ hasText: 'Rara Dinding' });
    await expect(row).toContainText('10:15–14:15');
    await expect(paper).not.toContainText('this week');
    await expect(paper.getByText(/^Printed from the roster of /)).toBeVisible();
    await page.emulateMedia({ media: null });
  });
  test('two people swap a day in the roster (TBL-031)', async ({ page }) => {
    const [one, two] = [await colleague('Nina Tukar'), await colleague('Oki Tukar')];
    const manager = await member('manager');
    const date = day(24);
    await manager.post(`${outlet()}/team/${one.staffId}/exceptions`, { date, entries: [{ kind: 'work', starts: 600, ends: 840 }] });
    await manager.post(`${outlet()}/team/${two.staffId}/exceptions`, { date, entries: [{ kind: 'off', starts: 0, ends: 1440 }] });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/team/roster?week=${weekStart(date)}&day=${date}`);
    const row = (name: string) => page.getByRole('listitem').filter({ hasText: name });
    await expect(row('Nina Tukar')).toContainText('10:00–14:00');
    await expect(row('Nina Tukar')).toContainText('this week');
    await page.getByRole('button', { name: /^Edit: Nina Tukar/ }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByLabel('Swap this day with someone').selectOption({ label: 'Oki Tukar, Day off' });
    await checkPage(page);
    await sheet.getByRole('button', { name: 'Swap hours' }).click();
    await expect(sheet).toBeHidden();
    await expect(row('Oki Tukar')).toContainText('10:00–14:00');
    await expect(row('Nina Tukar')).toContainText('Day off');
    await checkPage(page);
    // Oki gives the shift back, and takes one of Nina's on another day of that week.
    const other = weekStart(date) === date ? day(25) : weekStart(date);
    await manager.post(`${outlet()}/team/${one.staffId}/exceptions`, { date: other, entries: [{ kind: 'work', starts: 660, ends: 900 }] });
    await manager.post(`${outlet()}/team/${two.staffId}/exceptions`, { date: other, entries: [{ kind: 'off', starts: 0, ends: 1440 }] });
    await page.reload();
    await page.getByRole('button', { name: /^Edit: Oki Tukar/ }).click();
    await sheet.getByLabel('Swap this day with someone').selectOption({ label: 'Nina Tukar, Day off' });
    await sheet.getByLabel('Shift given in return').selectOption(other);
    await sheet.getByLabel('Shift given in return').scrollIntoViewIfNeeded();
    await checkPage(page);
    await sheet.getByRole('button', { name: 'Swap hours' }).click();
    await expect(sheet).toBeHidden();
    await expect(row('Nina Tukar')).toContainText('10:00–14:00');
    await page.goto(`/team/roster?week=${weekStart(date)}&day=${other}`);
    await expect(row('Oki Tukar')).toContainText('11:00–15:00');
    await page.setViewportSize({ width: 1280, height: 800 });
    await checkPage(page);
  });

  test('someone calls in sick, and their visits of the day are handed over together on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const sick = await colleague('Tari Demam');
    const other = await colleague('Yuni Siaga');
    await book(at(37, '10:00'), 'cut', sick.staffId, 'Ayu Lestari');
    await book(at(37, '10:00'), 'cut', other.staffId, 'Bella Anggun');
    await book(at(37, '14:00'), 'cut', sick.staffId, 'Citra Melati');
    await book(at(37, '16:00'), 'cut', sick.staffId, 'Dinda Puspita');
    await page.goto('/team/attendance');
    await page.getByRole('button', { name: 'Record an absence' }).click();
    const form = page.getByRole('dialog');
    await form.getByLabel('Who is away?').selectOption({ label: 'Tari Demam' });
    await expect(form.getByLabel('Type of leave')).toHaveValue('sick');
    await expect(form.getByLabel('First day')).toHaveValue(day(0));
    await form.getByLabel('First day').fill(day(37));
    await checkPage(page);
    await form.getByRole('button', { name: 'Record an absence' }).click();
    await expect(page.getByText('3 visits need a decision')).toBeVisible();
    await page.getByRole('link', { name: 'Find someone else' }).click();

    await page.getByRole('button', { name: 'Hand over the visits of Tari Demam' }).click();
    const sheet = page.getByRole('dialog');
    const visit = (client: string) => sheet.getByRole('combobox', { name: client });
    // Someone is proposed for every visit, but nobody who is busy then.
    for (const client of ['Ayu Lestari', 'Citra Melati', 'Dinda Puspita']) await expect(visit(client)).not.toHaveValue('');
    await expect(visit('Ayu Lestari').getByRole('option', { name: 'Yuni Siaga' })).toHaveCount(0);
    await visit('Citra Melati').selectOption({ label: 'Yuni Siaga' });
    await visit('Dinda Puspita').selectOption({ label: 'Decide later' });
    await checkPage(page);
    await sheet.getByRole('button', { name: 'Hand over 2 visits' }).click();
    await expect(sheet).toHaveCount(0);
    const left = page.getByRole('listitem').filter({ hasText: 'With Tari Demam' });
    await expect(left).toHaveCount(1);
    await expect(left).toContainText('Dinda Puspita');
    await checkPage(page);
    await heard(sick, 'leave_recorded');
  });

  test('a visit that cannot be handed over stays open with the reason', async ({ page }) => {
    const sick = await colleague('Nanda Pilek');
    const other = await colleague('Oki Pengganti');
    await book(at(38, '10:00'), 'cut', sick.staffId, 'Fitri Handayani');
    await book(at(38, '14:00'), 'cut', sick.staffId, 'Gita Savitri');
    await page.goto(`/team/people/${sick.staffId}`);
    await page.getByRole('button', { name: 'Record an absence' }).click();
    await page.getByRole('dialog').getByLabel('First day').fill(day(38));
    await page.getByRole('dialog').getByRole('button', { name: 'Record an absence' }).click();
    await page.getByRole('link', { name: 'Find someone else' }).click();
    await page.getByRole('button', { name: 'Hand over the visits of Nanda Pilek' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByRole('combobox', { name: 'Fitri Handayani' }).selectOption({ label: 'Oki Pengganti' });
    await sheet.getByRole('combobox', { name: 'Gita Savitri' }).selectOption({ label: 'Oki Pengganti' });
    // Meanwhile the desk books that person for the second hour.
    await book(at(38, '14:00'), 'cut', other.staffId, 'Hesti Utami');
    await sheet.getByRole('button', { name: 'Hand over 2 visits' }).click();
    await expect(sheet.getByRole('combobox', { name: 'Fitri Handayani' })).toHaveCount(0);
    await expect(sheet.getByRole('combobox', { name: 'Gita Savitri' })).toHaveAccessibleDescription(/This person was just booked for something else/);
    await expect(sheet.getByRole('combobox', { name: 'Gita Savitri' })).toHaveValue('');
    await expect(sheet.getByRole('button', { name: /^Hand over/ })).toBeDisabled();
    await checkPage(page);
  });

  test('a last day moves later visits to the list and ends access', async ({ page }) => {
    const who = await colleague('Putri Pamit');
    await book(at(23, '10:00'), 'cut', who.staffId, 'Intan Permata');
    await page.goto(`/team/people/${who.staffId}`);
    await checkPage(page);
    await page.getByRole('button', { name: 'Set a last day' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByText('End access now').click();
    await sheet.getByRole('button', { name: 'End access now' }).last().click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'End access now' }).click();
    await expect(page.getByText('Has left the team')).toBeVisible();
    await expect(who.api.get(`${outlet()}/my-time`)).rejects.toThrow(/401/);
    await page.goto('/team/reassign');
    await expect(page.getByRole('listitem').filter({ hasText: 'With Putri Pamit' })).toContainText('Has left');
  });

  test('a broken chair is taken out of use, then put back after a repair', async ({ page }) => {
    const { id } = await (await api('manager')).post(`${outlet()}/units`, { kind: 'device', name: 'Steamer uji' });
    await page.goto(`/team/equipment/${id}`);
    await page.getByRole('button', { name: 'Report a fault' }).click();
    await page.getByRole('dialog').getByLabel('What is wrong?').fill('Tidak mau panas');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /Save record|Report a fault/ })
      .click();
    await expect(page.getByText('Out of use', { exact: true })).toBeVisible();
    await checkPage(page);
    await page.getByRole('button', { name: 'Record a check' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByText('Repair', { exact: true }).click();
    await sheet.getByLabel('What was done or found?').fill('Elemen pemanas diganti');
    await sheet.getByRole('checkbox', { name: /Back in use/ }).check();
    await sheet.getByRole('button', { name: 'Save record' }).click();
    await expect(page.getByText('Ready', { exact: true })).toBeVisible();

    // The next check is as far ahead as the last one was. Without a date, nothing more is planned.
    await (await api('manager')).post(`${outlet()}/equipment/${id}/logs`, { kind: 'check', topic: 'safety', note: 'Aman', passed: true, nextDue: day(90) });
    await page.reload();
    await page.getByRole('button', { name: 'Record a check' }).click();
    await sheet.getByLabel('About').selectOption({ label: 'Safety' });
    await expect(sheet.getByLabel('Check again by')).toHaveValue(day(90));
    await sheet.getByLabel('Check again by').fill('');
    await expect(sheet.getByText('If you leave this empty, no next check is planned.')).toBeVisible();
    await sheet.getByLabel('What was done or found?').fill('Kabel diperiksa');
    await sheet.getByText('Passed', { exact: true }).click();
    await checkPage(page);
    await sheet.getByRole('button', { name: 'Save record' }).click();
    await expect(page.getByText('Kabel diperiksa')).toBeVisible();
    await page.goto('/team/equipment');
    await expect(page.getByRole('listitem').filter({ hasText: 'Steamer uji' })).not.toContainText('check by');

    // What someone at the stations reports reaches the manager, and the news leads to the unit.
    await (await api('practitioner')).post(`${outlet()}/equipment/${id}/logs`, { kind: 'fault', note: 'Bocor lagi' });
    await page.goto('/team/open-close');
    await page.getByRole('button', { name: /^Notices/ }).click();
    await page
      .getByRole('dialog')
      .getByText(/Steamer uji was reported broken/)
      .click();
    await expect(page.getByRole('heading', { name: 'Steamer uji' })).toBeVisible();
    await expect(page.getByText('Bocor lagi')).toBeVisible();
    await (await api('manager')).post(`${outlet()}/equipment/${id}/logs`, { kind: 'repair', note: 'Beres', backInUse: true });
    await page.goto('/team/equipment');
    await checkPage(page);
  });
});

test.describe('as owner', () => {
  test.use(as('owner'));
  test('an invitation gives a one-time link that can be cancelled', async ({ page }) => {
    await page.goto('/team/access');
    await checkPage(page);
    await page.getByRole('button', { name: 'Invite to sign in' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Make the link' }).click();
    await expect(page.getByRole('dialog').getByLabel('Name')).toBeFocused();
    await expect(page.getByRole('dialog').getByRole('group', { name: 'Roles' })).toHaveAccessibleDescription('Choose at least one role.');
    await checkPage(page);
    const sheet = page.getByRole('dialog');
    await sheet.getByLabel('Name', { exact: true }).fill('Bella Uji');
    await sheet.getByLabel('Email').fill('bella-uji@example.test');
    await sheet
      .getByRole('group', { name: 'Kemang' })
      .getByRole('checkbox', { name: /Reception/ })
      .check();
    await checkPage(page);
    await sheet.getByRole('button', { name: 'Make the link' }).click();
    await expect(sheet.getByLabel('Link')).toHaveValue(/\/team\/invite#.{20,}/);
    await sheet.getByRole('button', { name: 'Close' }).last().click();
    await page.getByRole('button', { name: 'Cancel link for Bella Uji' }).click();
    await expect(page.getByText('Invitation for bella-uji@example.test')).toHaveCount(0);

    await page.getByRole('button', { name: 'Manage account of Farah Aulia' }).click();
    await page.getByRole('menuitem', { name: 'Password reset link' }).click();
    await expect(page.getByRole('dialog').getByLabel('Link')).toHaveValue(/\/team\/reset#.{20,}/);
  });

  test('closing needs a reason for what is open, and the next morning starts with the message', async ({ page }) => {
    const owner = await api('owner');
    const second = `/v1/branches/${salon().second}`;
    await owner.post(`${second}/drawers`, { opening: 0 });
    const today = toLocal(now(), 'Asia/Makassar').date;
    await page.goto('/team');
    await page.getByRole('combobox', { name: 'Outlet' }).selectOption({ label: 'Ubud' });
    const sign = page.getByRole('button', { name: 'Sign the closing' });
    // Today's drawer is no reason to hold up yesterday's closing.
    await page.goto(`/team/open-close/${addDays(today, -1)}`);
    await expect(page.getByText('The cash drawer is closed')).toBeVisible();
    await page.getByLabel('Message for the next shift').fill('Tolong pesan handuk bersih.');
    await checkPage(page);
    await sign.click();
    await expect(page.getByText('Outlet closed').first()).toBeVisible();

    await page.goto('/team/open-close');
    await expect(page.getByText('Tolong pesan handuk bersih.')).toBeVisible();
    await expect(page.getByText('First read the message from the last closing, above.')).toBeVisible();
    await page.getByRole('button', { name: 'I have read this' }).click();
    await expect(page.getByText(/^Read by Ayu Lestari/)).toBeVisible();
    await checkPage(page);

    await page.getByRole('tab', { name: 'Closing' }).click();
    await expect(page.getByText('The cash drawer is still open')).toBeVisible();
    await expect(page.getByRole('tabpanel', { name: 'Closing' }).locator('a[href="/team/drawer"]')).toHaveCount(1);
    await sign.click();
    await expect(page.getByLabel('Why carry on anyway?').first()).toBeFocused();
    await expect(page.getByLabel('Why carry on anyway?').first()).toHaveAccessibleDescription('Fill this in.');
    for (const why of await page.getByLabel('Why carry on anyway?').all()) await why.fill('Dihitung besok pagi bersama manajer');
    await checkPage(page);
    await sign.click();
    await expect(page.getByText('Outlet closed').first()).toBeVisible();
  });
});

test.describe('as reception', () => {
  test.use(as('desk'));
  test('everyone can see where they are signed in', async ({ page }) => {
    await page.goto('/team/security');
    await expect(page.getByText('This device')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Make new codes' })).toBeVisible();
    await checkPage(page);
  });
  test('reception cannot open access or team hours', async ({ page }) => {
    await page.goto('/team/security');
    await expect(page.getByRole('heading', { name: 'Devices' })).toBeVisible();
    for (const name of ['Access & roles', 'Team hours']) await expect(page.getByRole('link', { name })).toHaveCount(0);
    const desk = await api('desk');
    await expect(desk.get('/v1/access')).rejects.toThrow(/403/);
    await expect(desk.get(`${outlet()}/attendance?from=${day(-7)}&to=${day(-1)}`)).rejects.toThrow(/403/);
  });
});
