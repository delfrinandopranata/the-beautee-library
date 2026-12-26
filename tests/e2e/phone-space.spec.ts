import { as } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use({ ...as('owner'), viewport: { width: 390, height: 664 } });
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.getItem('tbl.locale') ?? localStorage.setItem('tbl.locale', 'en'));
});

test('the filter of the calendar stands beside the views and opens below it (TBL-036, TBL-093)', async ({ page }) => {
  await page.goto('/team/calendar?view=agenda');
  const filter = page.getByRole('button', { name: 'Filter', exact: true });
  const view = page.getByRole('radio', { name: 'Agenda' });
  await expect(page.getByRole('main').getByRole('status')).toHaveCount(0);
  await expect
    .poll(async () => {
      const [a, b] = [await filter.boundingBox(), await view.boundingBox()];
      return Math.abs((a?.y ?? 0) + (a?.height ?? 0) / 2 - (b?.y ?? 0) - (b?.height ?? 0) / 2);
    })
    .toBeLessThan(3);
  await expect(filter).toHaveAttribute('aria-expanded', 'false');
  await filter.focus();
  await page.keyboard.press('Enter');
  await expect(filter).toHaveAttribute('aria-expanded', 'true');
  await page.getByLabel('Practitioner', { exact: true }).selectOption({ label: 'Sinta' });
  await expect(page.getByRole('button', { name: 'Filter is on' })).toBeVisible();
  await checkPage(page);
  // It can be put away while it stays on, and an address with a filter opens it.
  await page.getByRole('button', { name: 'Filter is on' }).click();
  await expect(page.getByLabel('Practitioner', { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel('Practitioner', { exact: true })).not.toHaveValue('');
});

test('a row of tabs that is cut off fades on the side where there is more (TBL-093)', async ({ page }) => {
  await page.goto('/team/outlet');
  const strip = page.getByRole('tablist');
  await expect(strip).toHaveAttribute('data-hidden', / *after/);
  await checkPage(page);
  await strip.getByRole('tab').last().click();
  await expect(strip).toHaveAttribute('data-hidden', /^before *$/);
  // From the keyboard, the tab in use never stands in the faded part.
  await page.keyboard.press('ArrowLeft');
  await expect
    .poll(() =>
      strip.evaluate((s) => {
        const [r, on] = [s.getBoundingClientRect(), (document.activeElement as HTMLElement).getBoundingClientRect()];
        return on.left >= r.left + (s.dataset.hidden?.includes('before') ? 39 : 0) && on.right <= r.right - (s.dataset.hidden?.includes('after') ? 39 : 0);
      }),
    )
    .toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(strip).toHaveAttribute('data-hidden', /^ *$/);
});

test('the bar at the bottom shows where a page is found, and a wrong address leads back (TBL-093)', async ({ page }) => {
  const bold = (name: string) =>
    page
      .getByRole('navigation', { name: 'Main menu' })
      .getByText(name, { exact: true })
      .first()
      .evaluate((e) => Number(getComputedStyle(e).fontWeight) >= 700);
  await page.goto('/team/till');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect([await bold('Till'), await bold('Menu')]).toEqual([true, false]);
  await page.goto('/team/stock');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect([await bold('Till'), await bold('Menu')]).toEqual([false, true]);
  await page.goto('/team/no-such-page');
  await expect(page.getByRole('heading', { name: 'This page does not exist' })).toBeVisible();
  await checkPage(page);
  await page.getByRole('main').getByRole('link', { name: 'Calendar' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Calendar' })).toBeVisible();
});
