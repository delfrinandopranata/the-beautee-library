import { enter, inTheMorning } from './care-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use({ viewport: { width: 390, height: 844 } });

test('a manager keeps the last day of a permit and renews it (TBL-076)', async ({ page }) => {
  await inTheMorning('Sari Pagi', async ({ manager }) => {
    await enter(page, manager);
    await page.goto('/team/expiry-dates');
    await expect(page.getByText('Nothing kept yet')).toBeVisible();
    await checkPage(page);
    const date = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    const add = async (name: string, kind: string, whose: string, last: string) => {
      await page.getByRole('button', { name: 'Add expiry date' }).click();
      const form = page.getByRole('dialog', { name: 'Add expiry date' });
      await form.getByRole('textbox', { name: 'Name' }).fill(name);
      await form.getByRole('combobox', { name: 'Kind' }).selectOption(kind);
      await form.getByRole('combobox', { name: 'Belongs to' }).selectOption(whose);
      await form.getByLabel('Last day it is good').fill(last);
      await checkPage(page);
      await form.getByRole('button', { name: 'Save' }).click();
      await expect(form).toHaveCount(0);
    };
    await add('Business permit', 'Permit', 'The outlet', date(12));
    await add('Colour certificate', 'Certificate', 'Sari Pagi', date(300));
    const now = page.getByRole('list', { name: 'To take care of' });
    await expect(now.getByText('Business permit')).toBeVisible();
    await expect(page.getByRole('list', { name: 'Still good' }).getByRole('listitem')).toContainText('Sari Pagi');
    await checkPage(page);

    await page.getByRole('button', { name: 'Edit: Business permit' }).click();
    const form = page.getByRole('dialog', { name: 'Edit expiry date' });
    await form.getByLabel('Last day it is good').fill(date(377));
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toHaveCount(0);
    await expect(now).toHaveCount(0);
    await page.getByRole('button', { name: 'Remove: Colour certificate' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByText('Colour certificate')).toHaveCount(0);
    await expect(page.getByText('Business permit')).toBeVisible();
  });
});
