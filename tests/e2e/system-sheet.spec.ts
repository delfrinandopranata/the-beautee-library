import { at, book, day, member, outlet } from './desk-scene.ts';
import { as } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use(as('desk'));

test('TBL-094: the salon keeps working from the day sheet while the app is down, and enters the paper afterwards', async ({ page, context }) => {
  const kept = await book('Tiara Lembar', at(11, '09:00'), 'brows', 'sinta');
  await page.goto('/team/day-sheet');
  await expect(page.getByRole('link', { name: 'Day sheet' })).toBeVisible();
  await page.getByLabel('Date').fill(day(11));
  const sheet = page.getByRole('article', { name: 'Day sheet' });
  await expect(sheet.getByText('Tiara Lembar')).toBeVisible();
  await expect(sheet.getByText(/09:00–09:20 Brow shaping, Sinta/)).toBeVisible();
  // A sheet lies around at the desk, so it has no phone numbers.
  await expect(sheet.getByText('+62')).toHaveCount(0);
  await checkPage(page);

  // The interruption: nothing reaches the server any more. The sheet on the screen can still be printed.
  await context.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(sheet.getByText('Tiara Lembar')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Print the sheet' })).toBeEnabled();
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByRole('button', { name: 'Print the sheet' })).toBeHidden();
  await expect(sheet.getByRole('table')).toBeVisible();
  await expect(sheet.getByText('Do not promise new times.')).toBeVisible();
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1');
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
  await page.emulateMedia({ media: null });

  // Meanwhile a client booked online just before the line went down. The paper does not know about it.
  const online = await book('Vina Daring', at(11, '14:00'), 'brows', 'sinta');
  await context.setOffline(false);
  await page.reload();
  await expect(sheet.getByText(online.code)).toBeVisible();

  // Back in the app: a paper request for a free time is entered, one that clashes is refused and nothing is overwritten.
  const paper = await book('Wulan Kertas', at(11, '16:00'), 'brows', 'sinta');
  await expect(book('Yuni Bentrok', at(11, '14:00'), 'brows', 'sinta')).rejects.toThrow(/409/);
  await page.reload();
  for (const v of [kept, online, paper]) await expect(sheet.getByText(v.code)).toBeVisible();
  await expect(sheet.getByText('Yuni Bentrok')).toHaveCount(0);
  const { visits } = await (await member('desk')).get(`${outlet()}/calendar?from=${at(11, '00:00')}&to=${at(12, '00:00')}`);
  expect(visits.filter((v: { starts: number }) => v.starts === at(11, '14:00'))).toHaveLength(1);
});

test('TBL-094: the day sheet reads well on a phone and without visits', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/team/day-sheet?date=${day(12)}`);
  await expect(page.getByText('No visits on this date')).toBeVisible();
  await checkPage(page);
});
