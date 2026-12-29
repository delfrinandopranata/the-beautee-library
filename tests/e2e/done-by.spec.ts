import { salon } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { day } from './ops-helpers.ts';

const minute = (start: number) => ((start + 7 * 3600) % 86_400) / 60;

for (const width of [360, 1280])
  test(`a client who has to leave sees only times that are over by then at ${width} px (TBL-041)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
    await page.goto(`/book?pick=${salon().service.cut}..&step=time&date=${day(24)}`);
    const times = page.getByRole('radiogroup', { name: 'Start time' }).getByRole('radio');
    const by = page.getByLabel('Finished by');
    await expect(times.first()).toBeAttached();
    await page.getByRole('radiogroup', { name: 'Start time' }).getByText('00:30', { exact: true }).click();
    await expect(page.getByRole('button', { name: /^Take / })).toBeVisible();

    // A haircut takes 45 minutes. What starts at 00:15 is over at one, and the chosen 00:30 is not.
    await by.selectOption({ label: '01:00' });
    await expect(times.last()).toHaveAccessibleName('00:15');
    await expect(page.getByRole('button', { name: /^Take / })).toHaveCount(0);
    await checkPage(page);

    // The hour stays on another day.
    await page.getByLabel('Another date').fill(day(25));
    await expect(page.getByRole('heading', { level: 2 }).first()).toContainText(String(Number(day(25).slice(8))));
    await expect(by).toHaveValue('60');
    await expect(times.last()).toHaveAccessibleName('00:15');

    // Where nothing fits, one tap brings the other times back.
    await page.route('**/v1/availability', async (r) => {
      const a = await (await r.fetch()).json();
      await r.fulfill({ json: { ...a, slots: a.slots.filter((s: { start: number }) => minute(s.start) >= 600) } });
    });
    await page.getByLabel('Another date').fill(day(26));
    await expect(page.getByText('No time on this day is finished by 01:00.')).toBeVisible();
    await checkPage(page);
    await page.getByRole('button', { name: 'Show all times' }).click();
    await expect(by).toHaveValue('0');
    await expect(times.first()).toBeAttached();
  });
