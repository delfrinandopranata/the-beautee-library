import { as, salon } from './env.ts';
import { expect, test } from './fixtures.ts';

/** Links get cut off or edited by hand. A day that does not exist opens the page on a day that does. */
const WRONG = ['2026-02-31', '2026-13-01', '2026-1'];

test('TBL-093 a booking link with a day that does not exist still opens', async ({ page }) => {
  for (const date of WRONG) {
    await page.goto(`/book?pick=${salon().service.brows}..&step=time&date=${date}`);
    await expect(page.getByRole('radiogroup', { name: 'Day', exact: true }).getByRole('radio'), date).toHaveCount(7);
    await page.goto(`/waitlist?date=${date}`);
    await expect(page.getByRole('heading', { level: 1 }), date).toBeVisible();
  }
});

test('TBL-024 emptying the dates of a waiting list request keeps the form', async ({ page }) => {
  await page.goto('/waitlist');
  const dates = page.locator('main input[type="date"]');
  await expect(dates.first()).toBeVisible();
  for (const field of await dates.all()) await field.fill('');
  await expect(dates.first()).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

test.describe('the owner', () => {
  test.use(as('owner'));

  for (const [path, title] of [
    ['/team/calendar?date=', 'Calendar'],
    ['/team/calendar?view=week&date=', 'Calendar'],
    ['/team/calendar/new?date=', 'New visit'],
    ['/team/calendar/group?date=', 'Group visit'],
    ['/team/day-sheet?date=', 'Day sheet'],
    ['/team/open-close/', 'Open & close'],
  ] as const)
    test(`TBL-093 ${path} opens with a day that does not exist`, async ({ page }) => {
      for (const date of WRONG) {
        await page.goto(path + date);
        await expect(page.getByRole('heading', { level: 1, name: title }), date).toBeVisible();
        await expect(page.locator('main').getByRole('alert')).toHaveCount(0);
      }
    });
});
