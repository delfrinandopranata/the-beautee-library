import type { Page, Route } from '@playwright/test';
import { day } from './desk-scene.ts';
import { as, salon } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';

/** Keep one answer back until it is let go, as a slow connection does. */
async function hold(page: Page, path: string, answer: (route: Route) => Promise<void>) {
  let release = () => {};
  const held = new Promise<void>((done) => {
    release = done;
  });
  const seen = { asked: 0, answered: 0 };
  await page.route(path, async (route) => {
    seen.asked += 1;
    await held;
    await answer(route);
    seen.answered += 1;
  });
  return { release, seen };
}

test.describe('the team', () => {
  test.use(as('manager'));

  test('TBL-014 a panel that is still saving stays until the answer is there', async ({ page }) => {
    await page.goto(`/team/calendar?date=${day(44)}&view=day`);
    const { release } = await hold(page, '**/blocks', (r) =>
      r.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ error: { code: 'resource_blocked', message: 'resource_blocked' } }) }),
    );
    await page.getByRole('button', { name: 'Block time' }).click();
    const panel = page.getByRole('dialog', { name: 'Block time' });
    await panel.getByLabel('Who or what').selectOption({ label: 'Kursi 2' });
    await panel.getByLabel('Reason').fill('Broken base');
    await panel.getByRole('button', { name: 'Block this time' }).click();
    await panel.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByText('Still saving. One moment.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(panel).toBeVisible();
    release();
    // The answer was no, so what was written is still here and the panel can be closed.
    await expect(panel.getByRole('button', { name: 'Block this time' })).toBeEnabled();
    await expect(panel.getByLabel('Reason')).toHaveValue('Broken base');
    await panel.getByRole('button', { name: 'Close' }).click();
    await expect(panel).toHaveCount(0);
  });

  test('TBL-040 a group that changes during its check is not taken for checked', async ({ page }) => {
    await page.goto(`/team/calendar/group?date=${day(18)}`);
    const { release, seen } = await hold(page, '**/parties/preview', (r) => r.continue());
    for (const _ of [1, 2]) await page.getByLabel('Service', { exact: true }).first().selectOption({ label: 'Haircut' });
    const check = page.getByRole('button', { name: 'Check everyone’s time' });
    await check.click();
    await expect.poll(() => seen.asked).toBe(1);
    await page.getByLabel('Date', { exact: true }).fill(day(19));
    const answer = page.waitForResponse('**/parties/preview');
    release();
    await answer;
    await expect(check).toBeEnabled();
    await expect(page.getByText(/Everyone fits/)).toHaveCount(0);
    await check.click();
    await expect(page.getByText(/Everyone fits/)).toBeVisible();
    await checkPage(page);
  });
});

test('TBL-017 a client who has left the booking page is not pulled back when the time is held', async ({ page }) => {
  await page.goto(`/book?pick=${salon().service.brows}..&step=time`);
  const now = Math.floor(Date.now() / 1000);
  const { release, seen } = await hold(page, '**/v1/holds', (r) =>
    r.fulfill({ contentType: 'application/json', body: JSON.stringify({ holdId: 'late', expiresAt: new Date((now + 600) * 1000).toISOString(), start: now, end: now + 1800 }) }),
  );
  await page.getByRole('radiogroup', { name: 'Start time' }).getByRole('radio').first().click();
  await page.getByRole('button', { name: /^Take / }).click();
  await expect.poll(() => seen.asked).toBe(1);
  await page.getByRole('button', { name: 'Edit services' }).first().click();
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('Choose your services');
  release();
  await expect.poll(() => seen.answered).toBe(1);
  await page.waitForTimeout(500);
  await expect(heading).toHaveText('Choose your services');
  await expect(page).not.toHaveURL(/step=/);
});
