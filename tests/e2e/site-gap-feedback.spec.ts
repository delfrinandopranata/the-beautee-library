import { enter } from './care-scene.ts';
import { AUTH, BASE } from './env.ts';
import { expect, test } from './fixtures.ts';
import { type Colleague, checkQuiet, client, colleague, finished, outlet, person } from './relations-scene.ts';

let who: Colleague;
test.beforeAll(async () => {
  who = await colleague(`Laras Kabar ${Date.now() % 10_000}`);
});
/** Run the schedule as it will be a little more than two hours from now. */
async function later(seen: () => Promise<boolean>) {
  for (let i = 0; i < 20; i++) {
    if (await seen()) return;
    await fetch(`${BASE}/cdn-cgi/handler/scheduled?cron=*%2F5+*+*+*+*&time=${Date.now() + 7_500_000 + i * 300_000}`);
  }
  throw new Error('The request for feedback never came');
}

test('a client with an account is asked in the app and lands on the review form (TBL-085)', async ({ page }) => {
  const v = await finished(who, 'Tari Kabar');
  const me = await client('Tari Kabar', v);
  await later(async () => (await me.get('/v1/me/notices')).items.some((n: { kind: string }) => n.kind === 'visit_feedback'));
  await enter(page, me);
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'id'));
  await page.goto('/account/notices');
  await expect(page.getByText(/^Bagaimana .+ Anda pada .+ Tulis ulasan/)).toBeVisible();
  await checkQuiet(page);
  await page.getByRole('link', { name: 'Tulis ulasan' }).press('Enter');
  const heading = page.getByRole('heading', { name: 'Ulasan kunjungan ini' });
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await checkQuiet(page);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  await page.getByText('Hanya salon', { exact: true }).click();
  await page.getByRole('button', { name: 'Kirim ulasan' }).click();
  await expect(page.getByText('Hanya dibaca salon')).toBeVisible();
});

test('reception passes the request on, and its link opens the review form without an account (TBL-085)', async ({ browser, page }) => {
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  const name = `Gita Titip ${Date.now()}`;
  const v = await finished(who, name);
  const desk = await person('desk');
  await later(async () =>
    (await desk.get(`${outlet()}/handoffs?shown=500`)).items.some((n: { kind: string; visitId: string }) => n.kind === 'visit_feedback' && n.visitId === v.id),
  );
  const office = await browser.newContext({ storageState: `${AUTH}/desk.json`, viewport: { width: 1280, height: 860 } });
  await office.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  const reception = await office.newPage();
  await reception.goto(`${BASE}/team/messages`);
  const row = reception
    .getByRole('listitem')
    .filter({ hasText: name })
    .filter({ hasText: /Ask how .+ was/ });
  // These requests come after every message about a visit still to come, and the other tests leave many of those.
  const more = reception.getByRole('button', { name: 'Show more' });
  await expect(row.or(more).first()).toBeVisible();
  while (!(await row.isVisible())) {
    const before = await reception.getByRole('listitem').count();
    await more.click();
    await expect.poll(() => reception.getByRole('listitem').count()).toBeGreaterThan(before);
  }
  await row.getByRole('button', { name: 'Prepare the message' }).click();
  const text = await reception
    .getByRole('dialog', { name: `Message for ${name}` })
    .getByLabel('Message', { exact: true })
    .inputValue();
  expect(text).toMatch(/How was your visit|Bagaimana kunjungan Anda/);
  await office.close();

  await page.setViewportSize({ width: 320, height: 700 });
  const link = new URL(/https?:\/\/\S+/.exec(text)?.[0] ?? '');
  await page.goto(`${link.pathname}${link.search}${link.hash}`);
  await expect(page.getByRole('heading', { name: 'Your review of this visit' })).toBeFocused();
  await expect(page).not.toHaveURL(/#/);
  await checkQuiet(page);
});
