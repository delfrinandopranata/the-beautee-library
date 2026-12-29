import { bookVisit, enter, inTheMorning } from './care-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use({ viewport: { width: 390, height: 844 } });

test('a client says that they are coming, and reception finds who has not answered (TBL-043, TBL-047)', async ({ page, browser }) => {
  await inTheMorning('Intan Pagi', async ({ me, desk }) => {
    const v = await bookVisit('cut', me.staffId, 'Ayu Datang', 180);
    await bookVisit('cut', me.staffId, 'Bella Diam', 300);
    await page.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
    await page.goto(`/visit#${v.token}`);
    await expect(page.getByRole('heading', { name: 'Are you coming?' })).toBeVisible();
    await checkPage(page);
    await page.getByRole('button', { name: 'Yes, I am coming' }).click();
    await expect(page.getByText('The salon knows you are coming')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Yes, I am coming' })).toHaveCount(0);
    await checkPage(page);

    const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
    const team = await context.newPage();
    await enter(team, desk);
    await team.goto('/team/calendar');
    const ayu = team.getByRole('listitem').filter({ hasText: 'Ayu Datang' });
    await expect(ayu.getByText('Says they are coming')).toBeVisible();
    await checkPage(team);
    await team.goto('/team/calendar?status=unanswered');
    await expect(team.getByRole('listitem').filter({ hasText: 'Bella Diam' })).toBeVisible();
    await expect(ayu).toHaveCount(0);
    await context.close();
  });
});
