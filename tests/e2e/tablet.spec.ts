import { as } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use({ ...as('owner'), viewport: { width: 820, height: 1180 } });
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.getItem('tbl.locale') ?? localStorage.setItem('tbl.locale', 'en'));
});

test('on an upright tablet the button of a page stands beside its title (TBL-015)', async ({ page }) => {
  for (const [path, action] of [
    ['ledger', 'Post a journal'],
    ['day-sheet', 'Print the sheet'],
    ['equipment', 'Add a unit'],
    ['record-access', 'Give access'],
  ] as const) {
    await page.goto(`/team/${path}`);
    const button = page.getByRole('main').getByRole('button', { name: action });
    const title = page.getByRole('heading', { level: 1 });
    await expect(button).toBeVisible();
    const [b, h] = [await button.boundingBox(), await title.boundingBox()];
    expect(Math.abs((b?.y ?? 0) - (h?.y ?? 999)), path).toBeLessThan(20);
    expect((b?.x ?? 0) + (b?.width ?? 0), path).toBeGreaterThan(780);
    await checkPage(page);
  }
});

test('the places in the bar of a tablet are equally wide (TBL-013)', async ({ page }) => {
  await page.goto('/team/overview');
  const bar = page.getByRole('navigation', { name: 'Main menu' });
  await expect(bar).toBeVisible();
  const widths = await bar.locator('li, button').evaluateAll((all) => all.map((e) => e.getBoundingClientRect().width));
  expect(widths).toHaveLength(5);
  expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(2);
});

test('a sideways tablet shows the whole week, Sunday included (TBL-046)', async ({ page }) => {
  for (const width of [1024, 1180, 1280]) {
    await page.setViewportSize({ width, height: 820 });
    await page.goto('/team/calendar?view=week');
    const week = page.getByRole('region', { name: 'Week' });
    const sunday = week.getByRole('button', { name: /^Sun,/ });
    await expect(sunday).toBeVisible();
    const box = await sunday.boundingBox();
    expect((box?.x ?? width) + (box?.width ?? 0), `${width}`).toBeLessThanOrEqual(width);
    expect(await week.evaluate((e) => e.scrollWidth - e.clientWidth), `${width}`).toBeLessThan(2);
    await checkPage(page);
  }
});
