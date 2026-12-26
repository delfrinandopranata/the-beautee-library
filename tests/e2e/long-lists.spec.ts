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
