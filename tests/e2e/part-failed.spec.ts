import { bookVisit, colleague, outlet, person } from './care-scene.ts';
import { as, salon } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use(as('owner'));

/** Parts that stay hidden when there is nothing to say. A failed answer must not look like that. */
test('TBL-093 a part of a page that could not be loaded says so and comes back', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  await bookVisit('cut', (await colleague('Tara Gagal')).staffId, 'Sinar Poin', 60);
  const { clients } = await (await person('desk')).post(`${outlet()}/till/clients`, { search: 'Sinar Poin' });
  const parts: [string, RegExp, string][] = [
    ['/team/calendar', /\/interventions$/, 'Visits that need attention'],
    [`/team/clients/${clients[0].id}`, /\/points$/, 'Points'],
    ['/team/people', /\/team-accounts$/, 'Accounts that are not on the team list'],
    [`/team/services/${salon().service.cut}`, /\/launch$/, 'The check before booking'],
    ['/team/reports/custom', /\/reports\/saved$/, 'Saved reports'],
    ['/team/marketing', /\/outreach\/settings$/, 'Marketing settings'],
  ];
  for (const [path, address, part] of parts)
    await test.step(path, async () => {
      const failing = (url: URL) => address.test(url.pathname);
      await page.route(failing, (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"code":"internal","requestId":"req_test"}' }));
      await page.goto(path);
      const message = page.getByText(`${part} could not be loaded`);
      // The app asks three times before it gives up.
      await expect(message).toBeVisible({ timeout: 15_000 });
      await checkPage(page);
      await page.unroute(failing);
      await page.getByRole('button', { name: 'Try again' }).click();
      await expect(message).toBeHidden();
    });
});
