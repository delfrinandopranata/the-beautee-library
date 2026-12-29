import { enter } from './care-scene.ts';
import { salon } from './env.ts';
import { expect, test } from './fixtures.ts';
import { checkQuiet, client, colleague, finished } from './relations-scene.ts';

test('a client sees when a service is due again and looks for a time with the same person (TBL-036, TBL-042)', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  const who = await colleague(`Laras Kembali ${Date.now().toString(36).slice(-5)}`);
  const v = await finished(who, 'Dewi Kembali');
  await enter(page, await client('Dewi Kembali', v));
  await page.goto('/visits');
  const list = page.getByRole('region', { name: 'Time to come back' });
  await expect(list.getByRole('listitem')).toHaveText(/Last done .*\. Good again around .*\./);
  await checkQuiet(page);
  await list.getByRole('link', { name: /^Find a time for / }).click();
  await expect(page).toHaveURL(new RegExp(`/book\\?branch=kemang&pick=${salon().service.cut}\\.${who.staffId}&date=\\d{4}`));
  await expect(page.getByRole('heading', { name: 'Haircut' })).toBeVisible();

  // Several services, one of them due already, on a narrow phone.
  const due = (serviceId: string, title: string, late: boolean) => ({
    serviceId,
    title: { id: title, en: title },
    staffId: null,
    optionIds: [],
    branchSlug: 'kemang',
    timeZone: 'Asia/Jakarta',
    last: 1_790_000_000,
    due: 1_793_000_000,
    late,
    date: '',
  });
  await page.route('**/v1/me/again', (r) =>
    r.fulfill({ json: { services: [due(salon().service.cut, 'Haircut', true), due('sv_other', 'Balayage with a very long name indeed', false)] } }),
  );
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/visits');
  await expect(list.getByRole('listitem')).toHaveText([/It is time again\./, /Good again around/]);
  await checkQuiet(page);
});
