import type { Page } from '@playwright/test';
import { as } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { colleague, finished } from './relations-scene.ts';

test.use({ ...as('owner'), viewport: { width: 390, height: 844 } });
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.getItem('tbl.locale') ?? localStorage.setItem('tbl.locale', 'en'));
});

/** What has to be moved sideways to be read. */
const sideways = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('main *')]
      .filter((e) => ['auto', 'scroll'].includes(getComputedStyle(e).overflowX) && !e.matches('[role=tablist]') && e.scrollWidth > e.clientWidth + 2)
      .map((e) => e.textContent?.slice(0, 40)),
  );

test('accounts are found by name or sign-in name, and a team member by name (TBL-076)', async ({ page }) => {
  const mark = Date.now();
  await Promise.all(['Wening', 'Yuana', 'Zahra', 'Utari', 'Vina', 'Tiwi', 'Sekar'].map((n) => colleague(`${n} Cari ${mark}`)));
  for (const [path, list] of [
    ['access', 'Accounts'],
    ['people', 'Team members'],
  ] as const) {
    await page.goto(`/team/${path}`);
    const people = page.getByRole('list', { name: list });
    await expect(people.getByText(`Yuana Cari ${mark}`)).toBeVisible();
    const find = page.getByRole('searchbox', { name: 'Search by name' });
    await find.fill(`zahra cari ${mark}`);
    await expect(people.getByRole('listitem')).toHaveCount(1);
    await expect(people.getByText(`Zahra Cari ${mark}`)).toBeVisible();
    await checkPage(page);
    await find.fill('tidak ada orang ini');
    await expect(page.getByText('No name matches.')).toBeVisible();
    await checkPage(page);
    await find.fill('');
    await expect(people.getByText(`Yuana Cari ${mark}`)).toBeVisible();
  }
});

test('a name on the roster opens the person on a phone too (TBL-031)', async ({ page }) => {
  await page.goto('/team/roster');
  await page.getByRole('main').getByRole('link', { name: 'Mira', exact: true }).click();
  await expect(page).toHaveURL(/\/team\/people\/\w+/);
  await expect(page.getByRole('heading', { level: 1, name: 'Mira' })).toBeVisible();
});

test('no report on a phone has to be moved sideways (TBL-088, TBL-090, TBL-093)', async ({ page }) => {
  for (const path of ['operations', 'reports/retention', 'reports/margin', 'reports/capacity', 'privacy?tab=log', 'reports/custom']) {
    await page.goto(`/team/${path}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('main').getByRole('status', { name: 'Loading' })).toHaveCount(0);
    await page.waitForLoadState('networkidle');
    expect(await sideways(page), path).toEqual([]);
    await checkPage(page);
  }
});

test('the filter of the calendar stays beside the views on a small phone (TBL-032)', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const locale of ['id', 'en']) {
    await page.addInitScript((l) => localStorage.setItem('tbl.locale', l), locale);
    await page.goto('/team/calendar');
    const views = page.getByRole('radiogroup', { name: /^(Tampilan kalender|Calendar view)$/ });
    const filter = page.getByRole('button', { name: /^(Saring|Filter)/ });
    await expect(filter).toBeVisible();
    // Measured in one moment, because lists above can still arrive and push both down.
    const apart = await filter.evaluate(
      (e, v) => {
        const middle = (x: Element | null | undefined) => (x ? x.getBoundingClientRect().top + x.getBoundingClientRect().height / 2 : Number.NaN);
        return Math.abs(middle(e) - middle(v));
      },
      await views.elementHandle(),
    );
    expect(apart).toBeLessThan(2);
  }
  await checkPage(page);
});

test('the top bar keeps to one line on a small phone, also with several outlets (TBL-015)', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/team/reports/capacity');
  const top = page.getByRole('banner');
  await expect(top.getByLabel('Outlet')).toBeVisible();
  expect((await top.boundingBox())?.height).toBeLessThan(80);
});

test('the first client is in view on a small phone, and the list can be narrowed (TBL-080)', async ({ page }) => {
  await finished(await colleague('Rapi Daftar'), 'Klien Terlihat');
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/team/clients');
  await expect(page.getByRole('main').getByRole('listitem').first()).toBeInViewport();
  await page.getByRole('combobox', { name: 'Show', exact: true }).selectOption('New');
  await expect(page.getByText(/first visit/i).first()).toBeVisible();
  await checkPage(page);
  // A name that is chosen in a filter is not cut off.
  await page.goto('/team/history');
  const about = page.getByLabel('About', { exact: true });
  const who = page.getByLabel('Person', { exact: true });
  expect((await who.boundingBox())?.y).toBeGreaterThan((await about.boundingBox())?.y ?? 0);
  await checkPage(page);
  // Every colleague that a test adds brings places of their own, and theirs are found by name.
  for (const name of ['Tambah Kursi', 'Tambah Meja', 'Tambah Ruang']) await colleague(name);
  await page.goto('/team/equipment');
  await page.getByLabel('Search by name').fill('rapi daftar');
  await expect(page.getByRole('link', { name: /Tambah Kursi/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Kursi Rapi Daftar/ }).first()).toBeVisible();
  await checkPage(page);
});
