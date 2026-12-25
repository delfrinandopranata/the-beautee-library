import { as, BASE } from './env.ts';
import { heldBooking, outlet, person } from './finance-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';

test('TBL-062: a client says the transfer was sent, and finance finds nothing', async ({ browser, viewport }, info) => {
  const h = await heldBooking('Laras Transfer', info.project.name === 'phone' ? 5 : 6);
  const mine = await browser.newContext({ viewport, baseURL: BASE });
  const page = await mine.newPage();
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  await page.goto(`/visit#${h.token}`);
  const send = page.getByRole('button', { name: 'I have sent the transfer' });
  await expect(send).toBeVisible();
  await checkPage(page);
  await send.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText(/The visit is not confirmed until the money is seen/)).toBeVisible();
  await expect(send).toHaveCount(0);
  await checkPage(page);

  const office = await browser.newContext({ ...as('desk'), viewport: { width: 320, height: 700 }, baseURL: BASE });
  const desk = await office.newPage();
  await desk.goto('/team/deposits');
  const row = desk.getByRole('listitem').filter({ hasText: h.code });
  await expect(row).toContainText('Client says it was sent');
  await checkPage(desk);
  await row.getByRole('button', { name: 'Nothing arrived' }).click();
  await desk.getByRole('alertdialog').getByRole('button', { name: 'Nothing arrived' }).click();
  await expect(row.getByRole('button', { name: 'Client says it was sent' })).toBeVisible();
  expect((await (await person('desk')).get(`${outlet()}/visits/${h.id}`)).state).toBe('held');
  await page.goto('about:blank');
  await page.goto(`/visit#${h.token}`);
  await expect(send).toBeVisible();
  await office.close();
  await mine.close();
});
