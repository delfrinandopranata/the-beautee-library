import { addDays, toLocal, weekday } from '../../packages/domain/src/index.ts';
import { enter, inTheMorning, outlet } from './care-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use({ viewport: { width: 390, height: 844 } });

test('a practitioner says which day they would rather be off, and the manager sees it while planning (TBL-031)', async ({ page, browser }) => {
  await inTheMorning('Ratna Pagi', async ({ me, manager, timeZone }) => {
    const today = toLocal(Math.floor(Date.now() / 1000), timeZone).date;
    const week = addDays(today, 7 - ((weekday(today) + 6) % 7));
    const date = addDays(week, 2);
    await manager.post(`${outlet()}/team/${me.staffId}/exceptions`, { date, entries: [{ kind: 'work', starts: 540, ends: 1020 }] });

    await enter(page, me.api);
    await page.goto(`/team/time?week=${week}`);
    await page.getByRole('button', { name: 'Days I would rather be off' }).click();
    const sheet = page.getByRole('dialog', { name: 'Days I would rather be off' });
    await sheet.getByRole('checkbox').nth(2).check();
    await checkPage(page);
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect(sheet).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'My shifts' })).toContainText('would rather be off');
    await checkPage(page);

    const desk = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 1280, height: 900 } });
    const boss = await desk.newPage();
    await enter(boss, manager);
    await boss.goto(`/team/roster?week=${week}`);
    const row = boss.getByRole('row', { name: /Ratna Pagi/ });
    await expect(row).toContainText('would rather be off');
    await checkPage(boss);
    await row.getByRole('button').nth(2).click();
    await expect(boss.getByRole('dialog', { name: 'Ratna Pagi' })).toContainText('Ratna Pagi would rather be off on this day.');
    await checkPage(boss);
    await desk.close();
  });
});
