import { addDays, toLocal, weekday } from '../../packages/domain/src/index.ts';
import { colleague, enter, inTheMorning, outlet } from './care-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use({ viewport: { width: 390, height: 844 } });

test('a practitioner asks for cover, a free colleague offers, and the manager moves the hours (TBL-031)', async ({ page, browser }) => {
  await inTheMorning('Sinta Pagi', async ({ me, manager, timeZone }) => {
    const other = await colleague('Wening Ganti');
    const today = toLocal(Math.floor(Date.now() / 1000), timeZone).date;
    const week = addDays(today, 7 - ((weekday(today) + 6) % 7));
    const date = addDays(week, 2);
    const plan = (staffId: string, entries: object[]) => manager.post(`${outlet()}/team/${staffId}/exceptions`, { date, entries });
    await plan(me.staffId, [
      { kind: 'work', starts: 540, ends: 1020 },
      { kind: 'break', starts: 720, ends: 780 },
    ]);
    await plan(other.staffId, [{ kind: 'off', starts: 0, ends: 1440 }]);

    await enter(page, me.api);
    await page.goto(`/team/time?week=${week}`);
    await page.getByRole('button', { name: 'Ask for cover' }).click();
    const sheet = page.getByRole('dialog', { name: 'Ask for cover' });
    await sheet.getByRole('combobox', { name: 'Shift' }).selectOption(date);
    await sheet.getByRole('textbox', { name: 'Note for your colleagues' }).fill('I can take a Saturday in return');
    await checkPage(page);
    await sheet.getByRole('button', { name: 'Ask for cover' }).click();
    await expect(sheet).toHaveCount(0);
    const mine = page.getByRole('list', { name: 'Cover needed' });
    await expect(mine).toContainText('Your shift, 09:00–17:00');
    await expect(mine).toContainText('Nobody has offered yet');
    await checkPage(page);

    const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
    const team = await context.newPage();
    await enter(team, other.api);
    await team.goto('/team/time');
    const theirs = team.getByRole('list', { name: 'Cover needed' });
    await expect(theirs).toContainText('I can take a Saturday in return');
    await theirs.getByRole('button', { name: /^I can do it: Sinta Pagi/ }).click();
    await expect(theirs).toContainText('You can do it. Waiting for a manager.');
    await checkPage(team);

    const desk = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 1280, height: 900 } });
    const boss = await desk.newPage();
    await enter(boss, manager);
    await boss.goto(`/team/roster?week=${week}`);
    const waiting = boss.getByRole('list', { name: 'Cover needed' });
    await expect(waiting).toContainText('Wening Ganti can take it over');
    await checkPage(boss);
    await waiting.getByRole('button', { name: /^Accept: Sinta Pagi/ }).click();
    await expect(waiting).toHaveCount(0);
    await expect(boss.getByRole('row', { name: /Wening Ganti/ })).toContainText('09:00–17:00');

    await team.goto(`/team/time?week=${week}`);
    await expect(team.getByRole('list', { name: 'My shifts' })).toContainText('09:00–17:00');
    await expect(theirs).toHaveCount(0);
    await context.close();
    await desk.close();
  });
});
