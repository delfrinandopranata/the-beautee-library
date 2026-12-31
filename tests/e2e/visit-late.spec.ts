import { arriveVisit, bookVisit, colleague, enter, inTheMorning } from './care-scene.ts';
import { as } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use({ viewport: { width: 390, height: 844 } });

test('a client who is running late tells the salon from the visit page, and the team sees it (TBL-043, TBL-047)', async ({ page, browser }) => {
  await inTheMorning('Sekar Pagi', async ({ me }) => {
    const v = await bookVisit('cut', me.staffId, 'Ratna Macet', 30);
    await page.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
    await page.goto(`/visit#${v.token}`);
    await expect(page.getByRole('heading', { name: 'Running late?' })).toBeVisible();
    const tell = page.getByRole('button', { name: 'Tell the salon' });
    await tell.click();
    await expect(page.getByText('Choose when you will arrive.')).toBeVisible();
    await checkPage(page);
    await page.getByRole('radio', { name: /^15 min/ }).click();
    await tell.click();
    const said = page.getByText(/^The salon knows you will arrive around/);
    await expect(said).toBeVisible();
    await checkPage(page);
    // Nothing else about the visit changed.
    await expect(page.getByRole('heading', { name: 'Your visit is confirmed' })).toBeVisible();

    const context = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
    const team = await context.newPage();
    await enter(team, me.api);
    await team.goto('/team/my-day');
    await expect(team.getByText('Ratna Macet').first()).toBeVisible();
    await expect(team.getByText(/^Says they will arrive around/)).toBeVisible();
    await expect(team.getByText('First visit on record')).toBeVisible();
    await checkPage(team);

    await page.getByRole('button', { name: 'Change the time of arrival' }).click();
    await page.getByRole('radio', { name: /^30 min/ }).click();
    await tell.click();
    await expect(said).toBeVisible();
    await page.getByRole('button', { name: 'I will be on time' }).click();
    await expect(page.getByRole('heading', { name: 'Running late?' })).toBeVisible();
    await team.reload();
    await expect(team.getByText('Ratna Macet').first()).toBeVisible();
    await expect(team.getByText(/^Says they will arrive around/)).toHaveCount(0);
    await context.close();
    await arriveVisit(v);
    // The page forgets the link when it closes, so it is opened again as from the message.
    await page.goto('/');
    await page.goto(`/visit#${v.token}`);
    await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Running late?' })).toHaveCount(0);
  });
});

test.describe('at reception', () => {
  test.use(as('desk'));
  test('the list of arrivals and the visit show when a late client expects to arrive (TBL-047)', async ({ page, browser }) => {
    const who = await colleague('Tiara Telat');
    const v = await bookVisit('brows', who.staffId, 'Dewi Telat');
    const guest = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
    const phone = await guest.newPage();
    await phone.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
    await phone.goto(`/visit#${v.token}`);
    await phone.getByRole('radio', { name: /^20 min/ }).click();
    await phone.getByRole('button', { name: 'Tell the salon' }).click();
    await expect(phone.getByText(/^The salon knows you will arrive around/)).toBeVisible();
    await guest.close();
    await page.goto('/team/arrivals');
    const row = page.getByRole('listitem').filter({ hasText: 'Dewi Telat' });
    await expect(row.getByText(/^Says they will arrive around/)).toBeVisible();
    await expect(row.getByText('First visit on record')).toBeVisible();
    await checkPage(page);
    await row
      .getByRole('button', { name: /Dewi Telat/ })
      .first()
      .click();
    const panel = page.getByRole('dialog', { name: 'Dewi Telat' });
    await expect(panel.getByText(/^Says they will arrive around/).first()).toBeVisible();
    await panel.getByText('History').click();
    await expect(panel.getByText('Client said they will be late')).toBeVisible();
    await checkPage(page);
  });
});
