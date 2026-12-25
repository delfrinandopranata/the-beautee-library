import { day } from './desk-scene.ts';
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
