import { at, book, day, seen } from './desk-scene.ts';
import { as } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';

const PHONE = { width: 390, height: 844 };

test.describe('reception', () => {
  test.use(as('desk'));

  test('TBL-046 a new visit is dated with one tap, and the weeks follow the date', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto('/team/calendar/new');
    const date = page.getByLabel('Date', { exact: true });
    const days = page.getByRole('radiogroup', { name: 'Day', exact: true }).getByRole('radio');
    await expect(days).toHaveCount(7);
    await expect(days.first()).toBeChecked();
    await expect(page.getByRole('button', { name: 'Previous week' })).toBeDisabled();
    await days.nth(1).click();
    await expect(date).toHaveValue(day(1));
    // The row stays where it is, so the next tap finds the same days.
    await expect(days.nth(1)).toBeChecked();
    await page.getByRole('button', { name: 'Next week' }).click();
    await expect(date).toHaveValue(day(7));
    await expect(days.first()).toBeChecked();
    await page.getByRole('button', { name: 'Previous week' }).click();
    await expect(date).toHaveValue(day(0));
    await date.fill(day(18));
    await expect(days.first()).toBeChecked();
    await page.getByRole('button', { name: 'Previous week' }).click();
    await expect(date).toHaveValue(day(11));
    await date.fill('');
    await expect(days.first()).not.toBeChecked();
    await expect(days).toHaveCount(7);
    await checkPage(page);
  });
});

test('TBL-043 a client changes the day with one tap, and the times open around the current one', async ({ page }) => {
  const visit = await book('Nadia Pindah', at(5, '15:00'), 'manicure', null);
  await page.setViewportSize(PHONE);
  await page.goto(`/visit#${visit.token}`);
  await page.getByRole('button', { name: 'Change the time' }).click();
  const dialog = page.getByRole('dialog', { name: 'Change the time' });
  const days = dialog.getByRole('radiogroup', { name: 'Day', exact: true }).getByRole('radio');
  await expect(days.nth(5)).toBeChecked();
  await expect(dialog.getByRole('radio', { name: 'Afternoon' })).toBeChecked();
  await days.nth(6).click();
  await expect(dialog.getByLabel('Date', { exact: true })).toHaveValue(day(6));
  await expect(dialog.getByRole('radio', { name: 'Afternoon' })).toBeChecked();
  await dialog.getByRole('radiogroup', { name: 'Free times' }).getByRole('radio').last().click();
  await checkPage(page);
  await dialog.getByRole('button', { name: /^Move to/ }).click();
  await expect(page.getByText('Your visit was moved')).toBeVisible();
  const moved = (await seen(visit)).starts;
  expect(moved).toBeGreaterThanOrEqual(at(6, '12:00'));
  expect(moved).toBeLessThan(at(6, '17:00'));
});

test.describe('the owner', () => {
  test.use(as('owner'));

  test('TBL-031 the roster shows the week in one row on a phone', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto('/team/roster');
    const days = page.getByRole('radiogroup', { name: 'Date' }).getByRole('radio');
    await expect(days).toHaveCount(7);
    expect(new Set(await days.evaluateAll((all) => all.map((d) => d.getBoundingClientRect().top))).size).toBe(1);
    await days.last().click();
    await expect(days.last()).toBeChecked();
    await checkPage(page);
  });
});
