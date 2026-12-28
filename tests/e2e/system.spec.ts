import { readFileSync } from 'node:fs';
import { at, book, member, outlet } from './desk-scene.ts';
import { as } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { failedTask } from './system-scene.ts';

const PHONE = { width: 390, height: 844 };

test.describe('the owner', () => {
  test.use(as('owner'));

  test('TBL-009: change history reads as sentences, filters by subject and person, and links to the visit', async ({ page }) => {
    const v = await book('Laras Riwayat', at(9, '10:00'), 'brows', 'sinta');
    await page.setViewportSize(PHONE);
    await page.goto('/team/history');
    await expect(page.getByRole('heading', { level: 1, name: 'Change history' })).toBeVisible();
    const row = page.getByRole('listitem').filter({ hasText: v.code });
    await expect(row.first()).toContainText('Nadia Putri');
    await checkPage(page);
    // The history names the visit, never the client or their number.
    await expect(page.getByText('Laras Riwayat')).toHaveCount(0);
    await expect(page.getByText('+62 81')).toHaveCount(0);
    // A code would read like "visit.create".
    expect(await page.locator('main').innerText()).not.toMatch(/\b[a-z_]+\.[a-z_]+\b(?!\w)/);

    await page.getByLabel('About').selectOption('team');
    await expect(row).toHaveCount(0);
    await page.getByLabel('About').selectOption('visits');
    await page.getByLabel('Person').selectOption({ label: 'Nadia Putri' });
    await expect(row.first()).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: 'Ayu Lestari' })).toHaveCount(0);
    await row.first().getByRole('button', { name: 'Everything about this' }).click();
    await expect(page.getByText('Only changes to one thing are shown.')).toBeVisible();
    await expect(row.first()).toContainText(/Support reference req_/);
    await page.getByRole('button', { name: 'Show everything' }).click();
    // Going back to a day before the salon opened leaves nothing, and today shows the visit again.
    await page.getByLabel('Up to').fill('2020-01-01');
    await expect(page.getByText('Change the choices above to see others.')).toBeVisible();
    await page.getByLabel('Up to').fill('');
    await row
      .first()
      .getByRole('link', { name: `Visit ${v.code}` })
      .click();
    await expect(page).toHaveURL(new RegExp(`visit=${v.id}`));
    await expect(page.getByText('Laras Riwayat').first()).toBeVisible();
  });

  test('TBL-009: older changes load on request', async ({ page }) => {
    const owner = await member('owner');
    for (let i = 0; i < 55; i++) await owner.put(`${outlet()}/features`, { feature: 'walk_ins', enabled: true });
    await page.goto('/team/history');
    const rows = page.locator('main').getByRole('listitem');
    await expect(rows).toHaveCount(50);
    await page.getByRole('button', { name: 'Load older changes' }).click();
    await expect.poll(() => rows.count()).toBeGreaterThan(50);
  });

  test('TBL-094: the System page shows the allowance, what to do about warnings and the last 14 days', async ({ page }) => {
    await page.goto('/team/operations');
    await expect(page.getByRole('heading', { level: 1, name: 'System' })).toBeVisible();
    for (const limit of ['100.000', '5.000.000', '500 MB']) await expect(page.getByText(new RegExp(`of ${limit.replaceAll('.', '\\.')}`)).first()).toBeVisible();
    await expect(page.getByText('The Cloudflare dashboard has the final figures.')).toBeVisible();
    await expect(page.getByText(JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version, { exact: true })).toBeVisible();
    await expect(page.getByRole('table', { name: 'The last 14 days' }).getByRole('row')).toHaveCount(15);
    await expect(page.getByText('No recovery drill has passed in the last 90 days')).toBeVisible();
    await expect(page.getByText(/follow the recovery guide/)).toBeVisible();
    await checkPage(page);
    await page.setViewportSize(PHONE);
    await checkPage(page);
  });

  test('TBL-009: a failed task can be tried again, or closed with a reason, exactly once', async ({ page }) => {
    const again = failedTask('visit.confirmed');
    const leave = failedTask('waitlist.expiry');
    await page.goto('/team/operations');
    await expect(page.getByText(/2 tasks failed after several tries/)).toBeVisible();
    await checkPage(page);
    const row = (code: string) => page.getByRole('listitem').filter({ hasText: code });
    await row(again.requestId).getByRole('button', { name: 'Try again' }).click();
    await expect(row(again.requestId)).toHaveCount(0);
    await row(leave.requestId).getByRole('button', { name: 'Leave it' }).click();
    const ask = page.getByRole('alertdialog');
    await ask.getByRole('radio', { name: 'No longer current' }).click();
    await checkPage(page);
    await ask.getByRole('button', { name: 'Close the task' }).click();
    await expect(page.getByText('No failed tasks')).toBeVisible();
    // A second person with an old page cannot decide again.
    const owner = await member('owner');
    await expect(owner.post(`/v1/ops/tasks/${again.id}/retry`)).rejects.toThrow(/409.*not_failed/);

    await page.getByLabel('Support reference').fill(leave.requestId);
    await page.getByRole('button', { name: 'Look up' }).click();
    const started = page.getByRole('heading', { name: 'Tasks it started' });
    await expect(started).toBeVisible();
    await expect(page.getByText('Not needed', { exact: true })).toBeVisible();
    await checkPage(page);
  });

  test('TBL-095: a support reference leads to what changed, without the client', async ({ page }) => {
    const v = await book('Rara Jejak', at(9, '12:00'), 'brows', 'sinta');
    const { entries } = await (await member('owner')).get(`/v1/audit?branchId=${outlet().split('/').at(-1)}&target=${v.id}`);
    await page.goto('/team/operations');
    await page.getByLabel('Support reference').fill(entries[0].requestId);
    await page.getByRole('button', { name: 'Look up' }).click();
    await expect(page.getByRole('heading', { name: 'What changed' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Tasks it started' })).toBeVisible();
    await expect(page.getByText('Rara Jejak')).toHaveCount(0);
    await page.getByLabel('Support reference').fill('req_unknown');
    await page.getByRole('button', { name: 'Look up' }).click();
    await expect(page.getByText('Nothing was saved under this reference')).toBeVisible();
  });

  test('TBL-096: a drill is recorded, and one failed check gives a warning', async ({ page }) => {
    await page.goto('/team/operations');
    const record = async (all: boolean) => {
      await page.getByRole('button', { name: 'Record a drill' }).click();
      const sheet = page.getByRole('dialog');
      await sheet.getByLabel(/^Minutes until/).fill('25');
      const boxes = sheet.getByRole('checkbox');
      await expect(boxes).toHaveCount(7);
      for (let i = all ? 0 : 1; i < 7; i++) await boxes.nth(i).click();
      if (!all) await checkPage(page);
      await sheet.getByRole('button', { name: 'Record a drill' }).click();
      await expect(sheet).toBeHidden();
    };
    await record(false);
    await expect(page.getByText('Did not match: Bookings')).toBeVisible();
    await expect(page.getByText('The last recovery drill did not fully match')).toBeVisible();
    await record(true);
    await expect(page.getByText('Everything matched')).toBeVisible();
    await expect(page.getByText('The last recovery drill did not fully match')).toBeHidden();
    await expect(page.getByText('No recovery drill has passed in the last 90 days')).toBeHidden();
  });

  test('TBL-063: the till settings say that a person confirms every payment', async ({ page }) => {
    await page.goto('/team/till-settings');
    await expect(page.getByText('Automatic confirmation is off')).toBeVisible();
    await expect(page.getByText('The app is not connected to any payment provider.')).toBeVisible();
    await checkPage(page);
  });
});

test.describe('other people', () => {
  test.use(as('desk'));
  test('TBL-009: reception sees neither the history nor the System page', async ({ page }) => {
    for (const path of ['/team/history', '/team/operations', '/team/gallery']) {
      await page.goto(path);
      await expect(page.getByText('This page does not exist or is not part of your role')).toBeVisible();
      await expect(page.getByRole('heading', { name: /Change history|^System$|Component gallery/ })).toHaveCount(0);
    }
    const desk = await member('desk');
    await expect(desk.get('/v1/ops')).rejects.toThrow(/403/);
  });
});
