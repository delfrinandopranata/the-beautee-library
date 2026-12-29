import { enter, inTheMorning } from './care-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use({ viewport: { width: 390, height: 844 } });

test('a manager puts a note on the team board, and a colleague reads it where they start their day (TBL-051)', async ({ page, browser }) => {
  await inTheMorning('Wulan Pagi', async ({ me, manager }) => {
    await enter(page, manager);
    await page.goto('/team/board');
    await expect(page.getByText('The board is empty')).toBeVisible();
    await checkPage(page);
    await page.getByRole('button', { name: 'Write a note' }).click();
    const form = page.getByRole('dialog', { name: 'Write a note' });
    await form.getByRole('button', { name: 'Put on the board' }).click();
    await expect(form.getByRole('textbox', { name: 'Note' })).toHaveAttribute('aria-invalid', 'true');
    await checkPage(page);
    await form.getByRole('textbox', { name: 'Note' }).fill('We open at ten tomorrow.\nPlease be here at half past nine.');
    await form.getByRole('button', { name: 'Put on the board' }).click();
    await expect(form).toHaveCount(0);
    const row = page.getByRole('listitem').filter({ hasText: 'We open at ten tomorrow.' });
    await row.getByText('Read by 0 of 2').click();
    await expect(row.getByText('Not read yet: Dini Pagi, Wulan Pagi')).toBeVisible();
    await checkPage(page);

    const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
    const team = await context.newPage();
    await enter(team, me.api);
    await team.goto('/team/my-day');
    const news = team.getByRole('region', { name: 'Team board' });
    await expect(news.getByText('We open at ten tomorrow.')).toBeVisible();
    await checkPage(team);
    await news.getByRole('button', { name: 'I have read this' }).click();
    await expect(news).toHaveCount(0);
    await team.goto('/team/board');
    await expect(team.getByText('You have read this')).toBeVisible();
    await expect(team.getByRole('button', { name: 'Write a note' })).toHaveCount(0);
    await checkPage(team);

    await page.reload();
    await expect(row.getByText('Read by 1 of 2')).toBeVisible();
    await row.getByRole('button', { name: 'Take down' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Take down' }).click();
    await expect(page.getByText('The board is empty')).toBeVisible();
    await team.reload();
    await expect(team.getByText('The board is empty')).toBeVisible();
    await context.close();
  });
});
