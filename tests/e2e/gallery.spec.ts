import type { Page } from '@playwright/test';
import { GALLERY } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';

/**
 * The picture of every component in every state. When a change is intended, run `pnpm baselines`:
 * it renews the pictures only after the layout checks pass.
 */
const PARTS = ['buttons', 'fields', 'choices', 'status', 'content'] as const;

async function open(page: Page, query = '') {
  await page.goto(`${GALLERY}${query}`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}
/** The loading state pulses for as long as it is shown, so the usual wait for it to end is left out. */
const still = (page: Page) => page.addStyleTag({ content: '.animate-pulse { animation: none !important }' });

for (const theme of ['light', 'dark'] as const)
  test(`TBL-012 every component state looks as agreed in ${theme}`, async ({ page }) => {
    await open(page, `?theme=${theme}`);
    for (const part of PARTS) await expect.soft(page.getByTestId(part)).toHaveScreenshot(`${part}-${theme}.png`);
  });

test('TBL-012 components fit a small phone in Indonesian', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await open(page, '?locale=id');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  for (const part of ['fields', 'choices', 'status'] as const) await expect.soft(page.getByTestId(part)).toHaveScreenshot(`${part}-small.png`);
});

test('TBL-020 high contrast strengthens borders and quiet text', async ({ page }) => {
  await page.emulateMedia({ contrast: 'more' });
  await open(page);
  for (const part of ['fields', 'content'] as const) await expect.soft(page.getByTestId(part)).toHaveScreenshot(`${part}-contrast.png`);
});

test('TBL-012 keyboard focus is visible on every kind of control', async ({ page }) => {
  for (const theme of ['light', 'dark']) {
    await open(page, `?theme=${theme}`);
    await still(page);
    const seen = new Set<string>();
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('Tab');
      const on = await page.evaluate(() => {
        const e = document.activeElement;
        if (!e || e === document.body) return null;
        const c = getComputedStyle(e);
        return { kind: e.getAttribute('role') ?? e.tagName.toLowerCase(), ring: c.outlineStyle !== 'none' && Number.parseFloat(c.outlineWidth) >= 2 };
      });
      if (!on) break;
      expect(on.ring, `${on.kind} in ${theme}`).toBe(true);
      seen.add(on.kind);
    }
    for (const kind of ['button', 'input', 'select', 'textarea', 'radio', 'checkbox', 'switch', 'tab']) expect(seen, theme).toContain(kind);
  }
});

test('TBL-016 component states meet WCAG 2.2 AA in both themes, and panels give focus back', async ({ page }) => {
  for (const theme of ['light', 'dark']) {
    await open(page, `?theme=${theme}`);
    await page.evaluate(() => {
      for (const e of document.querySelectorAll('.animate-pulse')) e.classList.remove('animate-pulse');
    });
    await checkPage(page);
  }
  for (const [name, role] of [
    ['Open a sheet', 'dialog'],
    ['Open a question', 'alertdialog'],
  ] as const) {
    await page.getByRole('button', { name }).press('Enter');
    await expect(page.getByRole(role)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name })).toBeFocused();
  }
});
