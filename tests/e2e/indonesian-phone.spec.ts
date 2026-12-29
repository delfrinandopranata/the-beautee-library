import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { messages } from '../../packages/i18n/src/index.ts';
import { bookVisit, colleague, enter, finishVisit, startVisit } from './care-scene.ts';
import { day } from './desk-scene.ts';
import { as } from './env.ts';
import { bill, pay } from './finance-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';

/**
 * Indonesian is the first language of the salon. English that slips in is not an error to any other test,
 * so these walk through the app in Indonesian and look for texts that belong to the English version.
 */
const indonesian = new Set<string>(Object.values(messages.id));
const keys = new Set<string>(Object.keys(messages.id));
const english = Object.entries(messages.en).filter(([, text]) => !indonesian.has(text));
const exact = new Set(english.map(([, text]) => text));
/** Sentences with a value inside, such as "{n} visits today". Short ones would match other things. */
const patterns = english
  .filter(([, text]) => text.includes('{') && text.replace(/\{\w+\}/g, '').split(/\s+/).length > 3)
  .map(([, text]) => new RegExp(`^${text.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{\w+\}/g, '.+')}$`));
const CALENDAR = /\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|May|June|July|August|October|December)\b/;

/** Everything a person reads or hears on this page. */
const words = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const out: string[] = [document.title];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) if (!n.parentElement?.closest('script, style, body [lang="en"]')) out.push(n.textContent ?? '');
    for (const el of document.querySelectorAll('[aria-label], [placeholder], [title], [alt]'))
      for (const a of ['aria-label', 'placeholder', 'title', 'alt']) out.push(el.getAttribute(a) ?? '');
    return [...new Set(out.map((s) => s.trim()).filter(Boolean))];
  });
const foreign = (s: string) => exact.has(s) || keys.has(s) || CALENDAR.test(s) || patterns.some((p) => p.test(s));
async function inIndonesian(page: Page): Promise<string[]> {
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('id');
  return (await words(page)).filter(foreign);
}
test.use({ locale: 'id-ID' });
const speakIndonesian = (page: Page) =>
  page.addInitScript(() => {
    try {
      localStorage.setItem('tbl.locale', 'id');
    } catch {}
  });
test.beforeEach(({ page }) => speakIndonesian(page));

test('the search for English texts finds them', async ({ browser }) => {
  const page = await browser.newPage({ locale: 'en-GB' });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('en');
  expect((await words(page)).filter(foreign).length).toBeGreaterThan(5);
  await page.close();
});

test('TBL-098 a guest books, visits and reads the receipt in Indonesian', async ({ page }) => {
  const settled = async () => {
    await checkPage(page);
    expect(await inIndonesian(page)).toEqual([]);
  };
  const times = page.getByRole('radiogroup', { name: 'Jam mulai' }).getByRole('radio');
  await page.goto('/');
  await page.getByRole('link', { name: /Potong rambut/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Potong rambut' })).toBeVisible();
  await settled();
  await page.getByRole('link', { name: 'Pesan layanan ini' }).click();
  await settled();
  await page.getByRole('button', { name: 'Cari jam' }).filter({ visible: true }).click();
  await expect(times.first()).toBeAttached();
  await settled();
  // A few days on, away from the times that other files book.
  const date = await page.getByLabel('Tanggal lain').inputValue();
  await page.getByRole('button', { name: 'Minggu berikutnya' }).click();
  await expect(page.getByLabel('Tanggal lain')).not.toHaveValue(date);
  await times.first().click();
  await page.getByRole('button', { name: /^Pilih jam / }).click();
  await expect(page.getByRole('heading', { name: 'Periksa dan konfirmasi' })).toBeVisible();
  await page.getByRole('button', { name: 'Konfirmasi kunjungan' }).click();
  await expect(page.getByText('Isi nama Anda.').first()).toBeVisible();
  await settled();
  await page.getByLabel('Nama', { exact: true }).fill('Tamu Bahasa');
  await page.getByLabel('Nomor telepon').fill('0812 0000 9801');
  await page.getByRole('checkbox', { name: 'Saya menyetujui harga dan ketentuan kunjungan' }).click();
  await page.getByRole('button', { name: 'Konfirmasi kunjungan' }).click();
  await expect(page).toHaveURL(/\/visit$/);
  await expect(page.getByText('Potong rambut').first()).toBeVisible();
  await settled();
});

test('TBL-098 the pages of a guest speak Indonesian', async ({ page }) => {
  const who = await colleague(`Ningsih ${Date.now().toString(36).slice(-5)}`);
  const v = await bookVisit('cut', who.staffId, 'Tamu Bahasa');
  const open = async (path: string) => {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await checkPage(page);
    expect(await inIndonesian(page), path).toEqual([]);
  };
  await open(`/visit#${v.token}`);
  await startVisit(who.api, v);
  await finishVisit(who.api, v);
  const b = await bill([], { visitId: v.id });
  await pay(b.id, 'qris');
  await page.goto('about:blank');
  await open(`/visit#${v.token}`);
  await page.getByRole('link', { name: 'Lihat struk' }).click();
  await expect(page.locator('article.receipt')).toContainText(b.number);
  expect(await inIndonesian(page)).toEqual([]);
  for (const path of ['/visits', '/account', '/account/reset', '/waitlist', '/queue/kemang', '/privacy', '/people/rani', '/entah', '/team/login']) await open(path);
});

/** Every page of the team that opens without choosing a record first. */
const areas = fileURLToPath(new URL('../../apps/web/src/staff/areas', import.meta.url));
const pages = readdirSync(areas)
  .flatMap((f) => [...readFileSync(resolve(areas, f), 'utf8').matchAll(/path: '([^':]+)'/g)].map((m) => m[1] as string))
  .filter((p) => p !== 'gallery');

test.describe('the team app', () => {
  test.use(as('owner'));
  test('TBL-098 every page of the team speaks Indonesian and fits a phone', async ({ page }) => {
    test.setTimeout(240_000);
    expect(pages.length).toBeGreaterThan(45);
    const found: string[] = [];
    for (const path of pages) {
      // Other files fill today's calendar with visits that end within seconds, which no real day has. A quiet day is looked at instead.
      await page.goto(`/team/${path}${path === 'calendar' ? `?date=${day(60)}` : ''}`);
      await expect(page.getByRole('heading', { level: 1 }), path).toBeVisible();
      await page.waitForLoadState('networkidle');
      try {
        await checkPage(page);
      } catch (e) {
        found.push(`${path}: ${String((e as Error).message).slice(0, 600)}`);
      }
      for (const s of await inIndonesian(page)) found.push(`${path}: ${s}`);
    }
    expect(found).toEqual([]);
  });
});

test('TBL-098 a practitioner works through a visit in Indonesian', async ({ page }) => {
  const who = await colleague(`Wulandari ${Date.now().toString(36).slice(-5)}`);
  const v = await bookVisit('cut', who.staffId, 'Tamu Kerja');
  await enter(page, who.api);
  await speakIndonesian(page);
  await startVisit(who.api, v);
  for (const path of ['my-day', `care/${v.id}`, 'resets', 'my-earnings', 'profile', 'security', 'time']) {
    await page.goto(`/team/${path}`);
    await expect(page.getByRole('heading', { level: 1 }), path).toBeVisible();
    await page.waitForLoadState('networkidle');
    await checkPage(page);
    expect(await inIndonesian(page), path).toEqual([]);
  }
  await finishVisit(who.api, v);
});
