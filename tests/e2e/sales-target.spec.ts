import { enter, inTheMorning } from './care-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use({ viewport: { width: 390, height: 844 } });

test('a manager sets a sales target and sees what each remaining day should bring (TBL-086)', async ({ page }) => {
  await inTheMorning('Tari Target', async ({ manager }) => {
    await enter(page, manager);
    await page.goto('/team/overview');
    await page.getByRole('button', { name: 'Set a target' }).click();
    const form = page.getByRole('dialog', { name: 'Sales target this month' });
    await form.getByLabel('Net sales a month').fill('31000000');
    await checkPage(page);
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(/of Rp31\.000\.000 \(0%\)/)).toBeVisible();
    await expect(page.getByText(/^Rp31\.000\.000 to go\. Days left, today included: \d+\. That is Rp[\d.]+ a day\.$/)).toBeVisible();
    await checkPage(page);
    await page.getByRole('button', { name: 'Change target' }).click();
    await form.getByLabel('Net sales a month').fill('');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('button', { name: 'Set a target' })).toBeVisible();
  });
});
