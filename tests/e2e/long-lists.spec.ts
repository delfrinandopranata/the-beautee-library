import { bookVisit } from './care-scene.ts';
import { as } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { clientOf, colleague, outlet, person } from './relations-scene.ts';

test.use(as('manager'));
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.getItem('tbl.locale') ?? localStorage.setItem('tbl.locale', 'en'));
});

test('a long list says that there is more, shows it, and keeps the place of someone at a keyboard (TBL-015, TBL-081)', async ({ page }) => {
  test.setTimeout(90_000);
  const v = await bookVisit('cut', (await colleague('Laras Panjang')).staffId, 'Raden Ayu Kusumawardhani Prameswari Hadiningrat-Sastroamidjojo', 20);
  const clientId = await clientOf(v);
  const manager = await person('manager');
  for (let i = 1; i <= 104; i++) await manager.post(`${outlet()}/clients/${clientId}/notes`, { body: `Catatan ${i}.` });

  // The name is there in full where reception looks for it.
  await page.goto('/team/arrivals');
  const name = page.getByText('Raden Ayu Kusumawardhani Prameswari Hadiningrat-Sastroamidjojo');
  await expect(name.first()).toBeVisible();
  expect(await name.first().evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);

  await page.goto(`/team/clients/${clientId}`);
  const notes = page.getByRole('list', { name: 'Notes for the desk' }).getByRole('listitem');
  await expect(notes).toHaveCount(50);
  // The visits are all there, so only the notes offer more.
  const more = page.getByRole('button', { name: 'Show more' });
  await expect(more).toHaveCount(1);
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(notes).toHaveCount(100);
  await expect(more).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(notes).toHaveCount(104);
  await expect(more).toHaveCount(0);
  await expect(page.getByText('Everything is shown.')).toBeFocused();
  await checkPage(page);
});

test('the rows on screen stay while more are fetched, and another list starts short again (TBL-093)', async ({ page }) => {
  const row = (i: number, state: string) => ({
    id: `cse_${state}${i}`,
    summary: `Keluhan ${i}`,
    origin: 'desk',
    state,
    dueOn: null,
    at: 1_700_000_000,
    resolvedAt: null,
    code: 'ABC123',
    starts: 1_700_000_000,
    client: `Klien ${state} ${i}`,
    assignee: null,
    redo: false,
    overdue: false,
  });
  let answer = () => {};
  const asked: string[] = [];
  await page.route(/\/cases\?/, async (route) => {
    const q = new URL(route.request().url()).searchParams;
    const n = Number(q.get('shown'));
    asked.push(`${q.get('state')} ${n}`);
    if (n > 50) await new Promise<void>((r) => (answer = r));
    const state = q.get('state') === 'active' ? 'open' : 'resolved';
    const cases = Array.from({ length: 600 }, (_, i) => row(i + 1, state)).slice(0, n);
    await route.fulfill({ json: { today: '2026-01-01', timeZone: 'Asia/Jakarta', manage: true, more: true, cases, people: [] } });
  });
  await page.goto('/team/cases');
  await page.getByRole('button', { name: 'Show more' }).click();
  await expect.poll(() => asked).toContain('active 100');
  await expect(page.getByText('Klien open 50', { exact: true })).toBeVisible();
  answer();
  await expect(page.getByText('Klien open 100', { exact: true })).toBeVisible();
  await page.getByRole('tab').nth(1).click();
  await expect(page.getByText('Klien resolved 50', { exact: true })).toBeVisible();
  await expect(page.getByText(/^Klien open/)).toHaveCount(0);
  await expect(page.getByText('Klien resolved 51', { exact: true })).toHaveCount(0);
  // At the most the server gives, the page says so instead of offering more.
  for (const n of [100, 200, 400, 500]) {
    await page.getByRole('button', { name: 'Show more' }).click();
    await expect.poll(() => asked).toContain(`resolved ${n}`);
    answer();
    await expect(page.getByText(`Klien resolved ${n}`, { exact: true })).toBeVisible();
  }
  await expect(page.getByText('Only the first 500 are shown.')).toBeVisible();
});

test('the site shows more reviews when asked, and a laptop fetches one photograph (TBL-083, TBL-093)', async ({ browser }) => {
  const context = await browser.newContext({ locale: 'en-GB', viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  const photographs = new Set<string>();
  page.on('request', (r) => /\/media\/salon/.test(r.url()) && photographs.add(new URL(r.url()).pathname));
  await page.route(/\/v1\/reviews\?/, async (route) => {
    const n = Number(new URL(route.request().url()).searchParams.get('limit'));
    const items = Array.from({ length: 9 }, (_, i) => ({ rating: 5, body: `Ulasan ${i + 1}`, name: 'Ayu', at: 1_700_000_000 - i, services: [] }));
    await route.fulfill({ json: { timeZone: 'Asia/Jakarta', average: 5, count: 9, waiting: 0, hidden: [], more: n < 9, items: items.slice(0, n) } });
  });
  await page.goto('/');
  const reviews = page.getByRole('region', { name: 'What clients say' }).getByRole('listitem');
  await expect(reviews).toHaveCount(6);
  await page.getByRole('button', { name: 'Show more' }).focus();
  await page.keyboard.press('Enter');
  await expect(reviews).toHaveCount(9);
  await expect(page.getByText('Everything is shown.')).toBeFocused();
  await checkPage(page);
  expect([...photographs]).toEqual(['/media/salon-portrait.webp']);
  await context.close();
});

test('a client reads their points and what they used up back to the start (TBL-084, TBL-061)', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 360, height: 740 }, serviceWorkers: 'block', storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'id'));
  const asked = (url: string) => Number(new URL(url).searchParams.get('shown'));
  await page.route(/\/v1\/me\/rewards\?/, async (route) => {
    const n = asked(route.request().url());
    const history = Array.from({ length: 34 }, (_, i) => ({
      id: `p${i}`,
      kind: i % 3 ? 'earn' : 'redeem',
      amount: i % 3 ? 12 : -40,
      at: 1_700_000_000 - i * 86_400,
      expiresAt: null,
    }));
    await route.fulfill({
      json: { enabled: true, points: 120, nextExpiry: null, policy: { earnPer: 10_000, pointValue: 100 }, credit: [], history: history.slice(0, n), more: n < 34 },
    });
  });
  await page.route(/\/v1\/me\/prepaid\?/, async (route) => {
    const n = asked(route.request().url());
    const credits = Array.from({ length: 52 }, (_, i) => ({ id: `c${i}`, kind: 'goodwill', hint: '', expiresAt: null, state: 'active', branchId: 'b', balance: i ? 0 : 50_000 }));
    await route.fulfill({ json: { packages: [], memberships: [], credits: credits.slice(0, n), more: n < 52 } });
  });
  await page.goto('/account');
  await page.getByRole('tab', { name: 'Buat akun' }).click();
  await page.getByLabel('Nama', { exact: true }).fill('Laras Lama');
  await page.getByLabel('Email').fill(`lama${Date.now()}@client.test`);
  await page.getByLabel('Nomor telepon').fill(`0812${String(Date.now()).slice(-8)}`);
  await page.getByLabel('Kata sandi baru').fill('melati di tepi kolam 9');
  await page.getByRole('button', { name: 'Buat akun' }).click();
  await page.getByRole('link', { name: 'Paket dan saldo' }).click();
  await page.getByText('Riwayat poin').click();
  const points = page.getByRole('group').filter({ hasText: 'Riwayat poin' }).getByRole('listitem');
  await expect(points).toHaveCount(30);
  await page.getByRole('group').getByRole('button', { name: 'Tampilkan lebih banyak' }).click();
  await expect(points).toHaveCount(34);
  // A day this long ago carries its year.
  await expect(points.first()).toContainText('15 Nov 2023');
  const credits = page.getByRole('main').getByRole('listitem').filter({ hasText: 'Saldo dari salon' });
  await expect(credits).toHaveCount(50);
  await expect(credits.first()).toContainText('50.000');
  await page.getByRole('button', { name: 'Tampilkan lebih banyak' }).click();
  await expect(credits).toHaveCount(52);
  await expect(page.getByText('Semua sudah ditampilkan.')).toHaveCount(2);
  await checkPage(page);
  await context.close();
});
