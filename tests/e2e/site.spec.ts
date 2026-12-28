import type { Page } from '@playwright/test';
import { salon } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { Visitor } from './salon.ts';

/** The choice list hides its input inside the label, so times are pressed by name. */
const firstTime = (page: Page) => page.getByRole('radiogroup', { name: 'Start time' }).getByRole('radio').first();

/** The date changes a moment after the press, so nothing is read before that. Late in the day the page first moves to the next day with a time. */
async function nextWeek(page: Page) {
  await expect(firstTime(page)).toBeAttached();
  const date = page.getByLabel('Another date');
  const before = await date.inputValue();
  await page.getByRole('button', { name: 'Next week' }).click();
  await expect(date).not.toHaveValue(before);
}

const total = (page: Page) => page.locator('[data-dock], aside').filter({ visible: true }).last();

test('TBL-041 a first-time guest books on a phone and gets a private link', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.getByRole('link', { name: /Haircut/ })).toBeVisible();
  await checkPage(page);
  await page.getByRole('link', { name: /Haircut/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Haircut' })).toBeFocused();
  await checkPage(page);
  await page.getByRole('link', { name: 'Book this service' }).click();
  await expect(page.getByRole('heading', { name: 'Choose your services' })).toBeVisible();
  await checkPage(page);
  await page.getByRole('button', { name: 'Find a time' }).filter({ visible: true }).click();
  await expect(page.getByRole('heading', { name: 'Choose a day and time' })).toBeFocused();
  await nextWeek(page);
  await firstTime(page).click();
  await checkPage(page);
  await page.getByRole('button', { name: /^Take / }).click();
  await expect(page.getByRole('heading', { name: 'Review and confirm' })).toBeFocused();
  await page.getByRole('button', { name: 'Confirm visit' }).click();
  // Several mistakes are listed above the form, and each entry leads to its field.
  const mistakes = page.getByRole('group', { name: 'Complete these parts first' });
  await expect(mistakes).toBeFocused();
  await expect(mistakes.getByRole('button')).toHaveCount(3);
  await expect(page.getByText('Tick this to continue.')).toBeVisible();
  await checkPage(page);
  await mistakes.getByRole('button', { name: 'Phone number' }).click();
  await expect(page.getByLabel('Phone number')).toBeFocused();
  await page.getByLabel('Phone number').fill('0812 0000 1234');
  await expect(mistakes.getByRole('button', { name: 'Phone number complete' })).toBeVisible();
  await checkPage(page);
  await page.getByLabel('Name', { exact: true }).fill('Tamu Pertama');
  // With one mistake left the page goes straight to it.
  await page.getByRole('button', { name: 'Confirm visit' }).click();
  await expect(mistakes).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'I accept the price and the visit terms' })).toBeFocused();
  await page.getByRole('checkbox', { name: 'I accept the price and the visit terms' }).click();
  await page.getByRole('button', { name: 'Confirm visit' }).click();
  await expect(page).toHaveURL(/\/visit$/);
  await expect(page.getByText('Haircut').first()).toBeVisible();
  await checkPage(page);
});

test('TBL-013 opening a profile and coming back keeps the date, options and total', async ({ page }) => {
  const s = salon();
  await page.goto(`/book?pick=${s.service.colour}..&date=`);
  await page.getByRole('radio', { name: /^Long/ }).click();
  await page.getByRole('checkbox', { name: 'Gloss' }).click();
  await page.getByLabel('With whom').selectOption({ label: 'Rani' });
  await expect(total(page)).toContainText('920.000');
  await page.getByRole('link', { name: 'About Rani' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Rani' })).toBeVisible();
  await checkPage(page);
  await page.goBack();
  await expect(page.getByRole('radio', { name: /^Long/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Gloss' })).toBeChecked();
  await expect(page.getByLabel('With whom')).toHaveValue(s.staff.rani);
  await expect(total(page)).toContainText('920.000');
  await page.getByRole('button', { name: 'Find a time' }).filter({ visible: true }).click();
  await nextWeek(page);
  const date = await page.getByLabel('Another date').inputValue();
  await page.reload();
  await expect(page.getByLabel('Another date')).toHaveValue(date);
  await expect(total(page)).toContainText('920.000');
});

test('TBL-013 choices made in quick succession on a slow phone all count', async ({ page, browserName }) => {
  await page.goto(`/book?pick=${salon().service.colour}..`);
  await expect(page.getByRole('checkbox', { name: 'Gloss' })).toBeVisible();
  // Only Chromium can be slowed down. The other engines get the same quick taps at full speed.
  const slow = browserName === 'chromium' ? await page.context().newCDPSession(page) : null;
  await slow?.send('Emulation.setCPUThrottlingRate', { rate: 6 });
  // Faster than the screen can follow.
  const long = await page.getByRole('radio', { name: /^Long/ }).elementHandle();
  const gloss = await page.getByRole('checkbox', { name: 'Gloss' }).elementHandle();
  await page.evaluate(
    async (taps) => {
      for (const tap of taps) {
        (tap as HTMLElement).click();
        await new Promise((r) => setTimeout(r));
      }
    },
    [long, gloss],
  );
  await slow?.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await expect(total(page)).toContainText('920.000');
  await expect(page.getByRole('radio', { name: /^Long/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Gloss' })).toBeChecked();
});

test('TBL-017 changing language midway keeps the time and price, in the outlet time zone', async ({ page }) => {
  const s = salon();
  await page.goto(`/book?pick=${s.service.brows}..&step=time`);
  await nextWeek(page);
  await firstTime(page).click();
  // The device is in New York. The page speaks of Jakarta time.
  await expect(page.getByText('WIB time, as at the Kemang outlet.')).toBeVisible();
  await page.getByRole('button', { name: /^Take / }).click();
  const when = page.locator('dd').first();
  const before = /\d\d:\d\d–\d\d:\d\d WIB/.exec((await when.textContent()) ?? '')?.[0] ?? 'missing';
  await page.getByLabel('Name', { exact: true }).fill('Wayan');
  await page.getByRole('button', { name: /Language/ }).click();
  await page.getByRole('menuitemradio', { name: 'Bahasa Indonesia' }).click();
  await expect(page.getByRole('heading', { name: 'Periksa dan konfirmasi' })).toBeVisible();
  await expect(when).toContainText(before);
  await expect(page.locator('dd').nth(1)).toContainText(/alis.*dengan /is);
  await expect(page.locator('dd').nth(3)).toContainText('120.000');
  await expect(page.getByLabel('Nama', { exact: true })).toHaveValue('Wayan');
  await checkPage(page);
});

test('TBL-016 a time that was just taken is announced and the next one works', async ({ page }, info) => {
  const s = salon();
  await page.goto(`/book?pick=${s.service.manicure}.${s.staff.mira}&step=time`);
  // A week of its own for each browser. They run side by side, and would take each other's next time.
  for (let week = 0; week <= ['desktop', 'phone', 'firefox', 'webkit', 'webkit-phone'].indexOf(info.project.name); week++) await nextWeek(page);
  await expect(page.getByRole('status').filter({ hasText: /times available on/ })).toHaveCount(1);
  // Keyboard only, holding the key as a finger does: into the times, then along with the arrows.
  await page.getByRole('radiogroup', { name: 'Start time' }).getByRole('radio').first().focus();
  await page.keyboard.press('ArrowRight', { delay: 60 });
  const label = (await page.getByRole('radiogroup', { name: 'Start time' }).getByRole('radio', { checked: true }).textContent()) ?? '';
  await rival(s, s.service.manicure, s.staff.mira, await page.getByLabel('Another date').inputValue(), label.trim());
  await page.getByRole('button', { name: /^Take / }).press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'This time was just taken' })).toBeVisible();
  await expect(page.getByRole('radio', { name: label.trim(), exact: true })).toHaveCount(0);
  // The pressed button is gone. The keyboard goes on from the times, without starting over at the top.
  await expect(page.getByRole('heading', { name: 'Start time' })).toBeFocused();
  const left = page.getByRole('radiogroup', { name: 'Start time' }).getByRole('radio');
  for (let i = 0; i < 6 && !(await left.evaluateAll((all) => all.includes(document.activeElement as HTMLElement))); i++) await page.keyboard.press('Tab');
  await page.keyboard.press('ArrowRight', { delay: 60 });
  await page.getByRole('button', { name: /^Take / }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Review and confirm' })).toBeFocused();
});

test('TBL-028 a price range is an estimate everywhere, and a large one asks for a deposit first', async ({ page }) => {
  const s = salon();
  await page.goto(`/book?pick=${s.service.balayage}..`);
  await expect(total(page)).toContainText('1.500.000–');
  await page.getByRole('button', { name: 'Find a time' }).filter({ visible: true }).click();
  await nextWeek(page);
  await firstTime(page).click();
  await expect(page.getByText('A deposit of Rp750.000 is required.')).toBeVisible();
  await page.getByRole('button', { name: /^Take / }).click();
  await expect(page.getByRole('checkbox', { name: 'I understand the estimate and accept the visit terms' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continue to deposit' })).toBeVisible();
});

test('an unknown address and an unknown service explain themselves', async ({ page }) => {
  await page.goto('/services/tidak-ada');
  await expect(page.getByText('This service is not available')).toBeVisible();
  await page.goto('/entah');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await page.getByRole('link', { name: 'See services' }).click();
  await expect(page.getByRole('link', { name: /Haircut/ })).toBeVisible();
});

/** Another guest takes the same person and time first. */
async function rival(s: ReturnType<typeof salon>, serviceId: string, staffId: string, date: string, clock: string) {
  const v = await new Visitor(s.base).open();
  const a = await v.post('/v1/availability', { branchId: s.branch, selections: [{ serviceId, staffId, optionIds: [] }], date });
  const [h = 0, m = 0] = clock.split(':').map(Number);
  const start = Date.parse(`${date}T00:00:00+07:00`) / 1000 + h * 3600 + m * 60;
  await v.post('/v1/holds', { branchId: s.branch, quoteId: a.quote.id, offerId: `at_${start}` });
}

test.describe('installed app', () => {
  test.use({ serviceWorkers: 'allow' });
  test('TBL-006 without a connection the catalogue still opens and booking says why it waits', async ({ page, context }) => {
    await page.goto('/');
    await page.evaluate(() => navigator.serviceWorker.ready);
    // The second visit is served through the worker, which keeps the shell and the catalogue.
    await page.reload();
    await expect(page.getByRole('link', { name: /Haircut/ })).toBeVisible();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await page.reload();
    await expect(page.getByRole('link', { name: /Haircut/ })).toBeVisible();
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('link', { name: /Haircut/ })).toBeVisible();
    await expect(page.getByText(/offline|no connection/i).first()).toBeVisible();
    // Nothing private is ever kept on the device.
    const kept = await page.evaluate(async () => {
      const urls: string[] = [];
      for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) urls.push(new URL(r.url).pathname);
      return urls.filter((u) => u.startsWith('/v1/'));
    });
    expect(kept.every((u) => u === '/v1/catalog' || u === '/v1/reviews')).toBe(true);
  });
});

test('TBL-032 booking opens on the first day with a free time, and a chosen day stays', async ({ page }) => {
  // The first day asked for has nothing left, as in the evening.
  let today = '';
  await page.route('**/v1/availability', async (route) => {
    const { date } = route.request().postDataJSON();
    today ||= date;
    const answer = await route.fetch();
    const next = [1, 2].map((n) => new Date(Date.parse(today) + n * 86_400_000).toISOString().slice(0, 10));
    await route.fulfill({ response: answer, json: { ...(await answer.json()), ...(date === today ? { slots: [], next } : {}) } });
  });
  await page.goto(`/book?pick=${salon().service.cut}..&step=time`);
  const day = page.getByLabel('Another date');
  const first = page.getByText('This is the first day with free times.', { exact: true });
  await expect(first).toBeVisible();
  await expect(day).not.toHaveValue(today);
  await expect(page.getByRole('radiogroup', { name: 'Start time' }).getByRole('radio').first()).toBeVisible();
  await checkPage(page);

  await day.fill(today);
  await expect(page.getByText('No free times on this day. The nearest days with space:')).toBeVisible();
  await expect(first).toBeHidden();
  await expect(day).toHaveValue(today);
});

test('TBL-021 a shared service or person leads to a page that a chat app can read', async ({ page }) => {
  // Without a share menu, as on most computers, the link is copied. The copy is caught here, since some browsers never let it be read.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: undefined });
    const writeText = async (text: string) => document.documentElement.setAttribute('data-copied', text);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText } });
  });
  for (const [path, name] of [
    ['/services/balayage', 'Balayage'],
    ['/people/rani', 'Rani'],
  ] as const) {
    await page.goto(path);
    await page.getByRole('button', { name: 'Share' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Link copied' })).toBeVisible();
    await checkPage(page);
    const url = (await page.locator('html').getAttribute('data-copied')) ?? '';
    // Read without running any script, as a chat app does.
    const text = await (await page.request.get(url)).text();
    expect(text).toMatch(new RegExp(`property="og:title" content="${name}, `));
    expect(text).toMatch(/property="og:image" content="http[^"]+\.webp"/);
  }
});
