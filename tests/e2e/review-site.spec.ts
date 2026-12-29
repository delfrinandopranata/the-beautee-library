import { enter } from './care-scene.ts';
import { salon } from './env.ts';
import { expect, test } from './fixtures.ts';
import { asGuest, type Colleague, checkQuiet, client, colleague, finished, outlet, paid, person } from './relations-scene.ts';

let who: Colleague;
test.beforeAll(async () => {
  who = await colleague(`Laras Ulasan ${Date.now().toString(36).slice(-5)}`);
});
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.getItem('tbl.locale') ?? localStorage.setItem('tbl.locale', 'en'));
});

test('a guest reviews a finished visit, chooses who reads it, and can take it back (TBL-085)', async ({ page }) => {
  const v = await finished(who, 'Dewi Bintang');
  await page.goto(`/visit#${v.token}`);
  await expect(page.getByRole('heading', { name: 'Your review of this visit' })).toBeVisible();
  await page.getByRole('button', { name: 'Send review' }).click();
  await expect(page.getByText('Choose one to five stars.')).toBeVisible();
  await expect(page.getByText('Choose who may read it.')).toBeVisible();
  const missing = page.getByRole('group', { name: 'Complete these parts first' });
  await expect(missing).toBeFocused();
  await missing.getByRole('button', { name: 'Your rating' }).click();
  await expect(page.getByRole('radio', { name: '1 out of 5 stars' })).toBeFocused();
  await checkQuiet(page);
  await page.getByRole('radio', { name: '4 out of 5 stars' }).click();
  await expect(page.getByText('Good', { exact: true })).toBeVisible();
  await page.getByLabel('In your words').fill('Potongannya rapi, tehnya enak.');
  await page.getByText('Everyone', { exact: true }).click();
  await page.getByLabel('Name to show').fill('Dewi');
  await checkQuiet(page);
  await page.getByRole('button', { name: 'Send and allow publishing' }).click();
  await expect(page.getByText('Waiting to be published')).toBeVisible();
  await checkQuiet(page);

  const manager = await person('manager');
  const { items } = await manager.get(`${outlet()}/reviews?show=waiting`);
  const mine = items.find((x: { code: string }) => x.code === v.code);
  await manager.post(`${outlet()}/reviews/${mine.id}/decision`, { to: 'approved' });
  const open = async () =>
    JSON.stringify(
      await manager.get(`/v1/reviews?branch=${(await manager.get('/v1/session')).branches.find((b: { id: string }) => b.id === salon().branch).name.toLowerCase()}&limit=50`),
    );
  expect(await open()).toContain('Potongannya rapi');
  await page.reload();
  await page.goto(`/visit#${v.token}`);
  await expect(page.getByText('On the public page')).toBeVisible();
  await page.getByRole('button', { name: 'Take it off the public page' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Take it off the public page' }).click();
  await expect(page.getByText('Only the salon can read this')).toBeVisible();
  expect(await open()).not.toContain('Potongannya rapi');
});

test('a client shares a code after a first visit, and cannot use it for themselves (TBL-085)', async ({ page }) => {
  const manager = await person('manager');
  const s = await manager.get(`${outlet()}/outreach/settings`);
  await (await person('owner')).put(`${outlet()}/features`, { feature: 'stored_value', enabled: true });
  await manager.put(`${outlet()}/outreach/settings`, {
    version: s.version,
    quietFrom: s.quietFrom,
    quietTo: s.quietTo,
    gapDays: s.gapDays,
    rules: s.rules,
    referral: { reward: 25_000, minSale: 100_000, perYear: 10 },
  });
  const v = await finished(who, 'Ratna Ajak');
  await enter(page, await client('Ratna Ajak', v));
  await page.goto(`/visits/${v.id}`);
  await expect(page.getByText(/you receive Rp25\.000 credit/)).toBeVisible();
  await page.getByRole('button', { name: 'Get my code' }).click();
  await expect(page.getByRole('button', { name: 'Copy code' })).toBeVisible();
  await checkQuiet(page);
  const { code } = await asGuest(v, 'GET', 'referral');
  await expect(asGuest(v, 'POST', 'referral', { code })).rejects.toThrow(/referral_(self|not_new)/);
});

test('a finished visit asks for the review before the permissions, and its receipt asks for no printer roll (TBL-085)', async ({ page }) => {
  const v = await paid(who, 'Sekar Struk');
  await enter(page, await client('Sekar Struk', v));
  await page.goto(`/visits/${v.id}`);
  const review = page.getByRole('heading', { name: 'Your review of this visit' });
  const permissions = page.getByRole('heading', { name: 'Your permissions' });
  await expect(review).toBeVisible();
  await expect(permissions).toHaveCount(1);
  await expect(async () => expect((await review.boundingBox())?.y).toBeLessThan((await permissions.boundingBox())?.y ?? 0)).toPass({ timeout: 5000 });
  await checkQuiet(page);

  await page.getByRole('link', { name: 'See receipt' }).click();
  await expect(page.getByRole('button', { name: 'Print' })).toBeVisible();
  await expect(page.getByText('INV-')).toBeVisible();
  await expect(page.getByText('58 mm')).toHaveCount(0);

  for (const path of ['/account/notices', '/account/prepaid']) {
    await page.goto(path);
    await page.getByRole('main').getByRole('link', { name: 'Account', exact: true }).click();
    await expect(page).toHaveURL(/\/account$/);
  }
});

test('a client goes from a message of the salon to booking again (TBL-084)', async ({ page }) => {
  const v = await finished(who, 'Nirmala Pesan');
  await enter(page, await client('Nirmala Pesan', v));
  // The message itself is written by the server, which campaigns.test.ts covers. Here it is only shown.
  const notice = (id: string, over: object) => ({
    id,
    kind: 'outreach',
    params: {},
    at: Math.floor(Date.now() / 1000) - 3600,
    unread: false,
    visitId: null,
    branchId: null,
    code: null,
    starts: null,
    service: null,
    branch: null,
    timeZone: null,
    client: null,
    ...over,
  });
  await page.route('**/v1/me/notices?*', (r) =>
    r.fulfill({
      json: {
        items: [
          notice('ntc_b', { params: { message: 'Time for your next visit.\nCode: LAGI, until 31 January 2027', book: '/book?branch=kemang' } }),
          notice('ntc_a', { params: { message: 'How is it settling?' }, visitId: v.id }),
        ],
        unread: 0,
        next: null,
      },
    }),
  );
  await page.goto('/account/notices');
  const asks = page.getByRole('listitem').filter({ hasText: 'How is it settling?' });
  await expect(asks.getByRole('link', { name: 'See the visit' })).toHaveAttribute('href', `/visits/${v.id}`);
  const invites = page.getByRole('listitem').filter({ hasText: 'Time for your next visit.' });
  await expect(invites.getByRole('link', { name: 'Choose which messages you get' })).toHaveAttribute('href', '/privacy');
  await checkQuiet(page);
  await invites.getByRole('link', { name: 'Choose a time' }).click();
  await expect(page).toHaveURL(/\/book/);
});
