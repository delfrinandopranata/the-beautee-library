import type { Page } from '@playwright/test';
import { bookVisit, colleague, enter, finishVisit, person, startVisit } from './care-scene.ts';
import { at, day, member, outlet } from './desk-scene.ts';
import { as, salon } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';

/** A closed day must lead somewhere: the next free dates are buttons, for the guest and for the desk. */
const close = async (n: number) => (await member('manager')).post(`${outlet()}/closures`, { dateFrom: day(n), dateTo: day(n), reasonId: 'Libur', reasonEn: 'Holiday' });
const dateButton = (page: Page, n: number) => page.getByRole('button', { name: new RegExp(`\\b${Number(day(n).slice(8))} [A-Z]`) });

test('a guest on a closed day goes on to the next free date with one press', async ({ page }) => {
  await close(53);
  await page.goto(`/book?pick=${salon().service.cut}..&step=time&date=${day(53)}`);
  await expect(page.getByLabel('Another date')).toHaveValue(day(53));
  await expect(dateButton(page, 54).last()).toBeVisible();
  await checkPage(page);
  await dateButton(page, 54).last().click();
  await expect(page.getByLabel('Another date')).toHaveValue(day(54));
  await expect(page.getByRole('radiogroup', { name: 'Start time' }).getByRole('radio').first()).toBeAttached();
});

test.describe('at the desk', () => {
  test.use(as('desk'));
  test('a closed day offers the next free dates for a new visit', async ({ page }) => {
    await close(50);
    await page.goto(`/team/calendar/new?date=${day(50)}`);
    await page.getByLabel('Service', { exact: true }).selectOption({ label: 'Haircut' });
    await expect(dateButton(page, 51).last()).toBeVisible();
    await checkPage(page);
    await dateButton(page, 51).last().click();
    await expect(page.getByLabel('Date', { exact: true })).toHaveValue(day(51));
  });
});

test('a corrective visit that was cancelled can be booked again from the complaint', async ({ page }) => {
  const me = await colleague('Ratih Ulang');
  await enter(page, await person('manager'));
  const v = await bookVisit('cut', me.staffId, 'Kirana Putri');
  await startVisit(me.api, v);
  await finishVisit(me.api, v);
  const { id } = await (await person('desk')).post(`${outlet()}/cases`, { visitCode: v.code, summary: 'Poni tidak rata' });
  const manager = await person('manager');
  const path = `${outlet()}/cases/${id}`;
  const c = await manager.get(path);
  const made = await manager.post(`${path}/redo`, { start: at(56, '10:00'), itemIds: c.items.map((i: { id: string }) => i.id), staffId: null, version: c.version });
  await page.goto(`/team/cases/${id}`);
  await expect(page.getByText(made.code)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Book a corrective visit' })).toBeHidden();
  await (await person('desk')).post(`${outlet()}/visits/${made.visitId}/close`, { reason: 'client', version: 2 });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Book a corrective visit' })).toBeVisible();
  await checkPage(page);
  if (process.env.SHOTS)
    for (const width of [390, 1280])
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme });
        await page.screenshot({ path: `${process.env.SHOTS}/case-${width}-${colorScheme}.png`, fullPage: true });
      }
});
