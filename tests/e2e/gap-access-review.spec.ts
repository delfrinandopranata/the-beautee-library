import { as } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { api } from './ops-helpers.ts';

test.use(as('owner'));

test('TBL-076: the owner reviews every account on a small phone and the result is kept', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/team/access');
  await expect(page.getByText(/without being on its team list$/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Access review' })).toBeVisible();
  await checkPage(page);
  const done = page.getByRole('list', { name: 'Access review' }).getByRole('listitem').first();
  let listed = 0;
  // Another test can add an account while this review is open. Saving is refused then, and the owner starts again.
  await expect(async () => {
    await page.getByRole('button', { name: 'Start a review' }).click();
    const sheet = page.getByRole('dialog');
    const save = sheet.getByRole('button', { name: 'Save the review' });
    await expect(save).toBeDisabled();
    listed = await sheet.getByRole('radiogroup').count();
    const first = sheet.getByRole('radiogroup').first();
    // The choice works from the keyboard, and closing is not offered for people on the team list.
    await first.getByRole('radio', { name: 'Keep' }).focus();
    await page.keyboard.press('Space');
    await expect(first.getByRole('radio', { name: 'Keep' })).toBeChecked();
    const mira = sheet.getByRole('radiogroup', { name: /Mira/ });
    await expect(mira.getByRole('radio', { name: 'Close account' })).toHaveCount(0);
    await mira.getByRole('radio', { name: 'Change roles' }).click();
    await expect(sheet.getByText(/^The roles of .*Mira.* do not change yet/)).toBeVisible();
    await sheet.getByRole('button', { name: 'Keep the rest' }).click();
    await sheet.getByLabel('Note').fill('Quarterly look');
    await checkPage(page);
    await save.click();
    await expect(sheet).toHaveCount(0);
    await expect(done).toContainText('1 to change, 0 closed');
  }).toPass();
  await done.getByRole('button', { name: /^See the review of/ }).click();
  await expect(page.getByRole('dialog')).toContainText('Quarterly look');
  await checkPage(page);
  const owner = await api('owner');
  const { reviews } = await owner.get('/v1/access/review');
  expect(reviews[0].accounts).toHaveLength(listed);
});
