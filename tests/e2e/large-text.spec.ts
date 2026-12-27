import type { Browser } from '@playwright/test';
import { arriveVisit, bookVisit, enter, colleague as practitioner, startVisit } from './care-scene.ts';

import { checkPage, expect, test } from './fixtures.ts';
import { client, colleague, paid } from './relations-scene.ts';
import type { Visitor } from './salon.ts';

/** A phone on which the person set the browser's text to twice its size, in Indonesian, whose words are longer. */
async function phone(browser: Browser, who: Visitor) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await enter(page, who);
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'id'));
  const session = await context.newCDPSession(page);
  await session.send('Page.enable');
  await session.send('Page.setFontSizes', { fontSizes: { standard: 32 } });
  return page;
}

test('with text at twice the size a practitioner can read the steps of a visit and reach its buttons (TBL-015)', async ({ browser }) => {
  const me = await practitioner('Gita Huruf');
  const visit = await bookVisit('brows', me.staffId, 'Sekar Besar');
  await arriveVisit(visit);
  await startVisit(me.api, visit);
  const page = await phone(browser, me.api);
  await page.goto(`/team/care/${visit.id}`);
  const step = page.locator('li[aria-current=step]');
  await expect(step).toBeVisible();
  // One letter below the other made a step taller than the screen.
  expect((await step.boundingBox())?.height).toBeLessThan(844 / 2);
  const dock = page.locator('[data-dock]');
  await expect(dock).toHaveCSS('position', 'static');
  await dock.getByRole('button').last().scrollIntoViewIfNeeded();
  await expect(dock.getByRole('button').last()).toBeInViewport({ ratio: 1 });
  await checkPage(page);
  await page.context().close();
});

test('with text at twice the size the visits of a client stay inside the screen (TBL-015)', async ({ browser }) => {
  const past = await paid(await colleague('Dewi Huruf'), 'Rara Besar');
  const page = await phone(browser, await client('Rara Besar', past));
  await page.goto('/visits');
  await expect(page.getByRole('link', { name: 'Pesan lagi' })).toBeVisible();
  await checkPage(page);
  await page.context().close();
});
