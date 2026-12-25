import type { Locator, Page } from '@playwright/test';
import { as } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use(as('owner'));

const LOOKS = ['light', 'dark', 'contrast', 'contrast_dark'] as const;
/** The gallery always shows a loading list, which the shared check would wait for. */
const check = async (page: Page) => {
  await page.evaluate(() => {
    // Scrolled at random, a button can be half under the top bar and look too small to tap.
    scrollTo(0, 0);
    for (const el of document.querySelectorAll('[data-gallery] .animate-pulse')) el.classList.remove('animate-pulse');
  });
  await checkPage(page);
};
const css = (l: Locator, name: string) => l.evaluate((el, n) => getComputedStyle(el).getPropertyValue(n), name);

for (const look of LOOKS)
  test(`TBL-012: every state shows without relying on colour, ${look}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/team/gallery?look=${look}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Component gallery' })).toBeVisible();
    const part = (name: string) => page.locator(`[data-gallery="${name}"]`);
    const state = (group: string, name: string) => part(group).locator(`[data-state-name="${name}"]`);

    // Focus is a ring of its own, at least three pixels wide.
    for (const [group, role] of [
      ['buttons', 'button'],
      ['fields', 'textbox'],
    ] as const) {
      const it = state(group, 'focus').getByRole(role);
      expect(await css(it, 'outline-style')).toBe('solid');
      expect(Number.parseFloat(await css(it, 'outline-width'))).toBeGreaterThanOrEqual(3);
    }
    // Real focus gives the same ring.
    const field = state('fields', 'ready').getByRole('textbox');
    await field.focus();
    expect(Number.parseFloat(await css(field, 'outline-width'))).toBeGreaterThanOrEqual(2);

    // Loading: busy for screen readers and a spinner to see.
    const busy = state('buttons', 'loading').getByRole('button');
    await expect(busy).toHaveAttribute('aria-busy', 'true');
    await expect(busy.locator('svg')).toBeVisible();
    // Unavailable: really disabled, with the reason in words.
    await expect(state('buttons', 'unavailable').getByRole('button')).toBeDisabled();
    await expect(state('buttons', 'unavailable')).toContainText('Unavailable because');
    await expect(state('fields', 'unavailable').getByRole('textbox')).toBeDisabled();
    // Invalid: marked, with an icon and words that belong to the field.
    const wrong = state('fields', 'invalid').getByRole('textbox');
    await expect(wrong).toHaveAttribute('aria-invalid', 'true');
    await expect(wrong).toHaveAccessibleDescription(/Fill this in first/);
    await expect(state('fields', 'invalid').locator('svg')).toBeVisible();
    // Selected: a tick, not only a tint.
    const chosen = part('choices').getByRole('radio', { checked: true });
    await expect(chosen).toHaveCount(2);
    for (const c of await chosen.all()) await expect(c.locator('svg')).toBeVisible();
    await expect(part('choices').getByRole('radio', { checked: false }).first().locator('svg')).toBeHidden();
    // Every status that carries a tone has an icon and words.
    const badges = part('status').locator('span[class*="-soft"]');
    expect(await badges.count()).toBeGreaterThan(4);
    for (const b of await badges.all()) await expect(b.locator('svg')).toHaveCount(1);
    await expect(part('empty').getByText('An empty list says what will show up here.')).toBeVisible();
    // The page is judged at its full height: wherever it is scrolled to, some button lies half under the fixed bar.
    await page.setViewportSize({ width: 390, height: await page.evaluate(() => document.documentElement.scrollHeight) });
    await check(page);
    await page.setViewportSize({ width: 390, height: 844 });

    await part('panels').getByRole('button', { name: 'Open the panel' }).click();
    const panel = page.getByRole('dialog');
    await expect(panel.getByRole('button', { name: 'Go ahead' })).toBeInViewport({ ratio: 1 });
    await check(page);
    await page.keyboard.press('Escape');
    await part('panels').getByRole('button', { name: 'Open the question' }).click();
    await check(page);
    await page.keyboard.press('Escape');
    await part('navigation').getByRole('button', { name: 'Open the menu' }).click();
    await expect(page.getByRole('menuitem', { name: 'Add' })).toBeVisible();
    // An open menu keeps the focus to itself and gives it back.
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[role=menu]')))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(part('navigation').getByRole('button', { name: 'Open the menu' })).toBeFocused();
  });

test('TBL-012: leaving the gallery gives the reader their own theme back', async ({ page }) => {
  await page.goto('/team/gallery?look=contrast_dark');
  await expect(page.locator('html')).toHaveAttribute('data-contrast', 'more');
  await page.getByRole('link', { name: 'System', exact: true }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'System' })).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-contrast', 'more');
});
