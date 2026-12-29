import { bookVisit, enter, inTheMorning, outlet } from './care-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use({ viewport: { width: 390, height: 844 } });

test('a practitioner writes down what a client left, and reception hands it back when they come (TBL-051)', async ({ page, browser }) => {
  test.slow();
  await inTheMorning('Sinta Pagi', async ({ me, desk }) => {
    await enter(page, me.api);
    await page.goto('/team/found');
    await expect(page.getByText('Nothing is kept here')).toBeVisible();
    await checkPage(page);
    await page.getByRole('button', { name: 'Write down an item' }).click();
    const form = page.getByRole('dialog', { name: 'Write down an item' });
    await form.getByRole('button', { name: 'Save the item' }).click();
    await expect(form.getByRole('textbox', { name: 'Item' })).toHaveAttribute('aria-invalid', 'true');
    await form.getByRole('textbox', { name: 'Item' }).fill('Blue folding umbrella');
    await form.getByRole('textbox', { name: 'Where it is kept' }).fill('Second drawer');
    // Whose it is, is for the desk.
    await expect(form.getByRole('heading', { name: 'Whose is it?' })).toHaveCount(0);
    await checkPage(page);
    await form.getByRole('button', { name: 'Save the item' }).click();
    await expect(form).toHaveCount(0);
    await expect(page.getByRole('listitem').filter({ hasText: 'Blue folding umbrella' })).toContainText('Nobody knows yet whose it is');
    await expect(page.getByRole('button', { name: /^Hand back/ })).toHaveCount(0);

    const visit = await bookVisit('cut', me.staffId, 'Ratna Payung', 60);
    const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
    const front = await context.newPage();
    await enter(front, desk);
    await front.goto('/team/found');
    const row = front.getByRole('listitem').filter({ hasText: 'Blue folding umbrella' });
    await row.getByRole('button', { name: 'Whose is it: Blue folding umbrella' }).click();
    const owner = front.getByRole('dialog', { name: 'Whose is it?' });
    await owner.getByRole('button', { name: 'Save the owner' }).click();
    await expect(owner.getByText('Choose a client.')).toBeVisible();
    await owner.getByRole('searchbox', { name: 'Search for a client' }).fill('Ratna Payung');
    await owner.getByRole('button', { name: 'Search', exact: true }).click();
    await owner.getByRole('button', { name: /Ratna Payung/ }).click();
    await checkPage(front);
    await owner.getByRole('button', { name: 'Save the owner' }).click();
    await expect(owner).toHaveCount(0);
    await expect(row.getByRole('link', { name: 'Ratna Payung' })).toBeVisible();
    await checkPage(front);

    await front.goto('/team/messages');
    await expect(front.getByRole('listitem').filter({ hasText: 'News of something left behind' })).toContainText('Ratna Payung');
    await front.goto(`/team/calendar?visit=${visit.id}`);
    const drawer = front.getByRole('dialog', { name: 'Ratna Payung' });
    await expect(drawer.getByText('Blue folding umbrella, kept in: Second drawer')).toBeVisible();
    await checkPage(front);
    await drawer.getByRole('link', { name: 'Open Left behind' }).click();
    await row.getByRole('button', { name: 'Hand back or remove: Blue folding umbrella' }).click();
    const end = front.getByRole('dialog', { name: 'Hand back or remove' });
    await end.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(end.getByText('Choose what happened.').first()).toBeVisible();
    await end.getByRole('radio', { name: 'Handed back to its owner' }).click();
    await checkPage(front);
    await end.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(front.getByText('Nothing is kept here')).toBeVisible();
    await front.getByRole('tab', { name: 'Closed' }).click();
    await expect(row).toContainText('Handed back');
    await checkPage(front);
    expect((await desk.get(`${outlet()}/visits/${visit.id}`)).leftBehind).toEqual([]);
    await context.close();
  });
});
