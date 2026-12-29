import { readFileSync } from 'node:fs';
import { at, book } from './desk-scene.ts';
import { as, salon } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { day } from './ops-helpers.ts';
import { type Colleague, checkQuiet, colleague, finished, paid, tick } from './relations-scene.ts';

let who: Colleague;
const stamp = Date.now().toString(36).toUpperCase().slice(-5);
test.beforeAll(async () => {
  who = await colleague(`Laras Angka ${stamp}`);
  await paid(who, `Bunga Laporan ${stamp}`);
  await finished(who, `Citra Tanpa Tagihan ${stamp}`);
  await tick();
});
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.getItem('tbl.locale') ?? localStorage.setItem('tbl.locale', 'en'));
});
test.use(as('owner'));

test('every figure on the overview opens the records behind it, and gaps are named with a cutoff (TBL-086)', async ({ page }) => {
  await page.goto('/team/overview');
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
  await expect(page.getByText(/^Not complete\. Figures up to/)).toBeVisible();
  await checkQuiet(page);
  await page.getByRole('button', { name: /completed visits? ha(s|ve) no bill yet/ }).click();
  let sheet = page.getByRole('dialog');
  await expect(sheet.getByText(/^\d+ records?\./)).toBeVisible();
  await checkQuiet(page);
  await page.keyboard.press('Escape');

  const net = page.getByRole('button', { name: /See the records behind Net sales/ });
  sheet = page.getByRole('dialog', { name: 'Net sales' });
  // Other files sell while this one reads, so a sale between the figure and its records means looking again.
  await expect(async () => {
    await page.reload();
    const shown = /Rp[\d.]+/.exec(await net.innerText())?.[0] ?? 'nothing';
    await net.click();
    await expect(sheet.getByText(`Together ${shown}.`)).toBeVisible({ timeout: 3000 });
  }).toPass({ timeout: 25_000 });
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Show as table' }).first().click();
  await expect(page.getByRole('table', { name: 'Money in by payment method' })).toBeVisible();
  await page.getByText('What these figures mean').click();
  await expect(page.getByText(/^Services and products after discounts and returns/)).toBeVisible();
  await page.getByLabel('Period').selectOption('month');
  await expect(page.getByText(/^Compared with .* to /)).toBeVisible();
  await checkQuiet(page);
});

test('shows hours, returning clients and margins with a table for every chart (TBL-087, TBL-088, TBL-089)', async ({ page }) => {
  await page.goto('/team/reports/capacity');
  await expect(page.getByRole('heading', { name: 'In short' })).toBeVisible();
  const week = page.getByRole('table', { name: 'Busy hours of the week' });
  await expect(week.getByRole('columnheader', { name: 'Mon' })).toBeVisible();
  await expect(week.getByRole('row', { name: /^10:00 \d+/ })).toBeVisible();
  // A long list starts with its first ten people. Whether it is long here depends on how many the other tests added.
  await expect(page.getByRole('table', { name: 'Team hours' })).toBeVisible();
  const all = page.getByRole('button', { name: /^Show all \d+: Team hours$/ });
  if (await all.isVisible()) {
    await expect(page.getByRole('table', { name: 'Team hours' }).getByRole('row')).toHaveCount(12);
    await all.click();
    await expect(page.getByRole('button', { name: 'Show only the first 10: Team hours' })).toHaveAttribute('aria-expanded', 'true');
  }
  await expect(page.getByRole('row', { name: new RegExp(`Laras Angka ${stamp}`) })).toBeVisible();
  await page.getByRole('button', { name: 'Show as table' }).last().click();
  await expect(page.getByRole('table', { name: 'Chair use' })).toBeVisible();
  await checkQuiet(page);
  await page.goto('/team/reports/retention');
  await expect(page.getByRole('heading', { name: 'New clients who came back' })).toBeVisible();
  await expect(page.getByText('Too early').filter({ visible: true }).first()).toBeVisible();
  await checkQuiet(page);
  await page.goto('/team/reports/margin');
  // Haircuts here use no recorded products, so what is left is said to be unknown and never guessed.
  await expect(page.getByRole('row', { name: /^Haircut/ })).toContainText('Unknown');
  await expect(page.getByText('Not included: wages, rent, marketing, waste, other expenses.')).toBeVisible();
  await checkQuiet(page);
});

test('shows sales month by month, the running month last in the chart and first in the table (TBL-086)', async ({ page }) => {
  await page.goto('/team/reports/months');
  await expect(page.getByRole('heading', { name: 'Month by month', level: 1 })).toBeVisible();
  const table = page.getByRole('table', { name: 'Figures by month' });
  await expect(table.getByRole('row').nth(1)).toContainText(/\(so far\).*Rp/);
  await checkPage(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(page.getByRole('list', { name: 'Figures by month' }).getByRole('listitem').first()).toContainText('Net sales');
  await checkPage(page);
});

test('puts the outlets side by side, and offers it only to someone with more than one (TBL-086)', async ({ page, browser }) => {
  await page.goto('/team/reports/outlets?period=year');
  await expect(page.getByRole('heading', { name: 'Compare outlets', level: 1 })).toBeVisible();
  const table = page.getByRole('table', { name: 'Figures by outlet' });
  await expect(table.getByRole('rowheader', { name: 'Kemang' })).toBeVisible();
  await expect(table.getByRole('rowheader', { name: 'Ubud' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Compare outlets' }).first()).toHaveAttribute('aria-current', 'page');
  await checkPage(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(page.getByRole('list', { name: 'Figures by outlet' }).getByRole('listitem').last()).toContainText('Total');
  await checkPage(page);

  const manager = await browser.newContext(as('manager'));
  const own = await manager.newPage();
  await own.goto('/team/reports/outlets');
  await expect(own.getByText('Nothing to compare yet')).toBeVisible();
  await expect(own.getByRole('link', { name: 'Month by month' }).first()).toBeVisible();
  await expect(own.getByRole('link', { name: 'Compare outlets' })).toHaveCount(0);
  await manager.close();
});

test('builds, saves, reopens and downloads a custom report (TBL-090)', async ({ page }) => {
  // A second row, so that there is something to add up.
  await finished(await colleague(`Mega Angka ${stamp}`), `Dina Laporan ${stamp}`);
  await page.goto('/team/reports/custom');
  await page.getByText('Visits', { exact: true }).click();
  await page.getByLabel('Group by').selectOption('staff');
  await page.getByLabel('Then by').selectOption('state');
  await page.getByLabel('Treatments').check();
  await expect(page.getByRole('row', { name: new RegExp(`Laras Angka ${stamp}`) }).first()).toBeVisible();
  await checkQuiet(page);
  await page.getByRole('button', { name: 'Save report' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Name').fill(`Kunjungan per orang ${stamp}`);
  await expect(sheet.getByText('Its period follows the calendar: This month so far.')).toBeVisible();
  await checkQuiet(page);
  await sheet.getByRole('button', { name: 'Save report' }).click();
  await page.reload();
  await page.getByLabel('Saved reports').selectOption({ label: `Kunjungan per orang ${stamp}` });
  await expect(page.getByLabel('Group by')).toHaveValue('staff');
  // The dates move along with the calendar, so the report is not stuck in the month that it was saved in.
  await expect(page.getByLabel('Period')).toHaveValue('month');
  await expect(page.getByText(/^Treatments: \d+ in total\.$/)).toBeVisible();
  const wait = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download CSV' }).click();
  const file = await wait;
  expect(file.suggestedFilename()).toMatch(/\.csv$/);
  expect(readFileSync(await file.path(), 'utf8')).toContain(`Laras Angka ${stamp}`);
  await page.getByRole('button', { name: 'Delete report' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Delete report' }).click();
  await expect(page.getByRole('option', { name: `Kunjungan per orang ${stamp}` })).toHaveCount(0);
});

test.describe('at the desk', () => {
  test.use(as('desk'));
  test('reports are not offered and not opened', async ({ page }) => {
    await page.goto('/team/clients');
    await expect(page.getByRole('heading', { name: 'Clients', level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Overview' })).toHaveCount(0);
    await page.goto('/team/overview');
    await expect(page.getByRole('heading', { name: 'Overview' })).toHaveCount(0);
  });
});

test('TBL-086 a manager finds what waits for a decision behind the bell of any page', async ({ browser }) => {
  const who = await colleague('Lia Cuti');
  await who.api.post(`/v1/branches/${salon().branch}/leave`, { kind: 'annual', from: day(24), to: day(24) });
  const context = await browser.newContext({ ...as('manager'), viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto('/team/calendar');
  await page.getByRole('button', { name: /^Notices/ }).click();
  const panel = page.getByRole('dialog', { name: 'Notices' });
  await expect(panel.getByText(/^\d+ leave requests?$/)).toBeVisible();
  await checkPage(page);
  await panel.getByRole('button', { name: 'Open overview' }).click();
  await page.getByRole('link', { name: /leave requests?/ }).click();
  await expect(page.getByRole('heading', { name: 'Team hours', level: 1 })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Lia Cuti' }).first()).toBeVisible();
  await context.close();
});

test('TBL-013, TBL-087: the owner starts at the overview, and a phone shows what is left of each item without scrolling sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/team');
  await expect(page.getByRole('heading', { name: 'Overview', level: 1 })).toBeVisible();
  const bar = page.getByRole('navigation', { name: 'Main menu' }).getByRole('link');
  expect(await bar.evaluateAll((all) => all.map((a) => a.getAttribute('href')))).toEqual(['/team/overview', '/team/calendar', '/team/arrivals', '/team/till']);
  for (const [path, list, figure] of [
    ['margin', 'Details', 'Contribution'],
    ['capacity', 'Team hours', 'Worked'],
  ] as const) {
    await page.goto(`/team/reports/${path}`);
    const total = page.getByRole('list', { name: list }).getByRole('listitem').filter({ hasText: 'Total' });
    await total.scrollIntoViewIfNeeded();
    await expect(total.getByText(figure, { exact: true })).toBeInViewport({ ratio: 1 });
    const box = await total.getByText(figure, { exact: true }).boundingBox();
    expect(box && box.x + box.width).toBeLessThanOrEqual(390);
    await checkPage(page);
  }
});

test('the message about the day says its figures and opens the overview of that day (TBL-086)', async ({ page }) => {
  // It is written an hour after closing, so the answer is made up here. The server's own tests write a real one.
  const date = day(-1);
  await page.route('**/v1/me/notices?*', (route) =>
    route.fulfill({
      json: {
        items: [
          {
            id: 'ntc_day',
            kind: 'day_end_open',
            params: { from: date, to: date, visits: 12, missed: 1, open: 2, amount: 2_450_000, next: 9 },
            at: Math.floor(Date.now() / 1000) - 600,
            unread: true,
            visitId: null,
            branchId: salon().branch,
            code: null,
            starts: null,
            service: null,
            branch: 'Kemang',
            timeZone: 'Asia/Jakarta',
            client: null,
          },
        ],
        unread: 1,
        next: null,
      },
    }),
  );
  await page.goto('/team/reports/capacity');
  await page.getByRole('button', { name: /^Notices/ }).click();
  const note = page
    .getByRole('dialog')
    .getByRole('button', { name: /at Kemang\. Visits completed: 12\. Not closed yet: 2\. No-shows: 1\. Net sales: Rp2\.450\.000\. Booked for the next day: 9\./ });
  await expect(note).toBeVisible();
  await checkQuiet(page);
  await note.click();
  await expect(page).toHaveURL(new RegExp(`/team/overview\\?period=custom&from=${date}&to=${date}$`));
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
});

test('shows how full the coming four weeks are, and opens the calendar on a quiet day (TBL-087)', async ({ page }) => {
  await book(`Wulan Minggu Depan ${stamp}`, at(19, '11:00'), 'cut', null);
  await page.goto('/team/reports/ahead');
  await expect(page.getByRole('heading', { name: 'Coming weeks', level: 1 })).toBeVisible();
  const grid = page.getByRole('table', { name: 'Day by day' });
  await expect(grid.getByRole('columnheader', { name: 'Mon' })).toBeVisible();
  await expect(grid.getByRole('cell', { name: /: (\d+|Closed|Nobody on duty)$/ })).toHaveCount(28);
  // At least the visit above is ahead, whatever other tests booked.
  await expect(page.getByRole('definition').filter({ hasText: /^[1-9]\d*$/ })).toBeVisible();
  await checkPage(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(page.getByRole('heading', { name: 'Week by week' })).toBeVisible();
  await checkPage(page);
  await page.getByRole('list', { name: 'Days with the most free time' }).getByRole('link').first().click();
  await expect(page).toHaveURL(/\/team\/calendar\?view=day&date=\d{4}-\d\d-\d\d/);
});

test('names the services that take longer than planned, and leaves out times that cannot be right (TBL-053, TBL-087)', async ({ page }) => {
  // The visits of these tests are over within seconds.
  await page.goto('/team/reports/durations');
  await expect(page.getByRole('heading', { name: 'How long services take', level: 1 })).toBeVisible();
  await expect(page.getByText(/^\d+ treatments? not counted$/)).toBeVisible();
  await checkPage(page);

  const cut = salon().service.cut;
  const service = (id: string, en: string, treatments: number, planned: number, took: number, over: number) => ({ id, name: { id: en, en }, treatments, planned, took, over });
  await page.route('**/reports/durations?*', (r) =>
    r.fulfill({
      json: {
        asOf: Math.floor(Date.now() / 1000),
        enough: 5,
        odd: 0,
        services: [
          service(cut, 'Haircut', 42, 60, 73, 21),
          service('b', 'Balayage with a very long name indeed', 9, 180, 171, 0),
          service('c', 'Brows', 12, 30, 31, 0),
          service('d', 'Facial', 2, 60, 90, 2),
        ],
      },
    }),
  );
  await page.reload();
  const change = page.getByRole('list', { name: 'Times worth changing' });
  await expect(change.getByRole('listitem')).toHaveText([/Haircut.*Planned 60 min, really 73 min, over 42 treatments.*13 min longer/, /Balayage.*9 min shorter/]);
  await expect(page.getByRole('table', { name: 'Figures by service' }).getByRole('row')).toHaveCount(5);
  await checkPage(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await checkPage(page);
  await change.getByRole('link', { name: /Haircut/ }).click();
  await expect(page).toHaveURL(new RegExp(`/team/services/${cut}`));
});

test('shows how long clients wait, and names the hour and the day with the longest waits (TBL-087)', async ({ page }) => {
  await page.goto('/team/reports/waits');
  await expect(page.getByRole('heading', { name: 'How long clients wait', level: 1 })).toBeVisible();
  // Whether there are visits yet depends on the tests before this one.
  await expect(page.getByText(/^(Average wait|No waiting times yet)$/).first()).toBeVisible();
  await checkPage(page);

  const part = (key: number, visits: number, minutes: number) => ({ key, visits, minutes });
  await page.route('**/reports/waits?*', (r) =>
    r.fulfill({
      json: {
        asOf: Math.floor(Date.now() / 1000),
        enough: 5,
        odd: 1,
        visits: 40,
        minutes: 8,
        long: 6,
        late: 10,
        hours: [part(9, 18, 2), part(13, 19, 14), part(16, 3, 40)],
        weekdays: [part(0, 20, 5), part(6, 20, 11)],
      },
    }),
  );
  await page.reload();
  // 16:00 waited longer, but over three visits only.
  await expect(page.getByText('13:00–14:00, 14 min on average')).toBeVisible();
  await expect(page.getByText('Saturday, 11 min on average')).toBeVisible();
  await expect(page.getByText('15%', { exact: true })).toBeVisible();
  await expect(page.getByText('25%', { exact: true })).toBeVisible();
  await expect(page.getByText('1 visit not counted')).toBeVisible();
  await checkPage(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await checkPage(page);
});

test('shows which services clients take together, with the share of each (TBL-087)', async ({ page }) => {
  await page.goto('/team/reports/together');
  await expect(page.getByRole('heading', { name: 'Taken together', level: 1 })).toBeVisible();
  await expect(page.getByText(/of visits had more than one service/)).toBeVisible();
  await checkPage(page);

  const service = (id: string, en: string, visits: number) => ({ id, name: { id: en, en }, visits });
  await page.route('**/reports/together?*', (r) =>
    r.fulfill({
      json: {
        asOf: Math.floor(Date.now() / 1000),
        enough: 3,
        visits: 120,
        several: 42,
        pairs: [
          { visits: 30, services: [service('b', 'Balayage with a very long name indeed', 40), service('c', 'Haircut', 90)] },
          { visits: 3, services: [service('d', 'Brows', 4), service('c', 'Haircut', 90)] },
        ],
      },
    }),
  );
  await page.reload();
  await expect(page.getByText('35% of visits had more than one service: 42 of 120.')).toBeVisible();
  const pairs = page.getByRole('list', { name: 'Most often together' }).getByRole('listitem');
  await expect(pairs).toHaveText([/Balayage.* \+ Haircut75% of visits with Balayage.*33,3% of visits with Haircut30 visits/, /Brows \+ Haircut.*3 visits/]);
  await checkPage(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await checkPage(page);
});
