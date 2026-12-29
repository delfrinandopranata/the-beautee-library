import { enter, inTheMorning } from './care-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use({ viewport: { width: 390, height: 844 } });

test('a manager gives a colleague a task, who ticks it off where they start their day (TBL-051)', async ({ page, browser }) => {
  await inTheMorning('Tari Pagi', async ({ me, manager }) => {
    await enter(page, manager);
    await page.goto('/team/tasks');
    await expect(page.getByText('Nothing to do')).toBeVisible();
    await checkPage(page);
    const add = async (what: string, who: string, again: string) => {
      await page.getByRole('button', { name: 'Add task' }).click();
      const form = page.getByRole('dialog', { name: 'Add task' });
      await form.getByRole('textbox', { name: 'Task' }).fill(what);
      await form.getByRole('combobox', { name: 'For' }).selectOption(who);
      await form.getByRole('combobox', { name: 'Repeats' }).selectOption(again);
      await checkPage(page);
      await form.getByRole('button', { name: 'Add task' }).click();
      await expect(form).toHaveCount(0);
    };
    await add('Photograph the new display', 'Tari Pagi', 'Does not repeat');
    await add('Check the first aid box', 'Anyone', 'Every week');
    await expect(page.getByRole('listitem').filter({ hasText: 'Photograph the new display' })).toContainText('Tari Pagi');
    await checkPage(page);

    const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
    const team = await context.newPage();
    await enter(team, me.api);
    await team.goto('/team/my-day');
    const mine = team.getByRole('region', { name: 'Tasks' });
    await expect(mine.getByText('1 task for you today')).toBeVisible();
    await expect(mine.getByText('Check the first aid box')).toHaveCount(0);
    await checkPage(team);
    await mine.getByRole('button', { name: 'Done: Photograph the new display' }).click();
    await expect(mine).toHaveCount(0);

    await team.goto('/team/tasks');
    await expect(team.getByRole('button', { name: 'Add task' })).toHaveCount(0);
    await team.getByRole('button', { name: 'Done: Check the first aid box' }).click();
    // The weekly one is back, for its next day.
    await expect(team.getByRole('list', { name: 'Later' }).getByText('Check the first aid box')).toBeVisible();
    await expect(team.getByRole('list', { name: 'Done' }).getByRole('listitem')).toHaveCount(2);
    await checkPage(team);
    await team.getByRole('button', { name: 'Open again: Photograph the new display' }).click();
    await expect(team.getByRole('list', { name: 'Today' }).getByText('Photograph the new display')).toBeVisible();

    await page.reload();
    await page.getByRole('button', { name: 'Remove: Check the first aid box' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByRole('list', { name: 'Later' })).toHaveCount(0);
    await context.close();
  });
});
