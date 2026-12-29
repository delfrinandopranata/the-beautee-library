import { day } from './desk-scene.ts';
import { as } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use({ ...as('desk'), viewport: { width: 390, height: 844 } });

test('reception sends the free times of a day in the language of the client (TBL-036, TBL-041)', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto(`/team/calendar/new?date=${day(12)}`);
  const send = page.getByRole('button', { name: 'Send free times' });
  await expect(page.getByLabel('Service', { exact: true })).toBeVisible();
  await expect(send).toHaveCount(0);
  await page.getByLabel('Service', { exact: true }).selectOption({ label: 'Haircut' });
  await page.getByRole('radio', { name: 'Bahasa Indonesia' }).click();
  await send.click();
  const sheet = page.getByRole('dialog', { name: 'Send free times' });
  const text = sheet.getByLabel('Message');
  await expect(text).toHaveValue(/^Halo,\n\nIni jam mulai yang masih kosong/);
  await expect(text).toHaveValue(/• \d\d:\d\d( sampai \d\d:\d\d)?\n/);
  // Nobody was chosen, so there is no number to write to.
  await expect(sheet.getByRole('link')).toHaveCount(0);
  await checkPage(page);
  await text.fill('Halo, jam 10 kosong');
  await sheet.getByRole('button', { name: 'Copy message' }).click();
  await expect(page.getByText('Message copied.')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('Halo, jam 10 kosong');
  await sheet.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('radio', { name: 'English' }).click();
  await send.click();
  await expect(text).toHaveValue(/^Hello,\n\nThese start times are free for Haircut at The Beautee Library/);
  await sheet.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Add a new client' }).click();
  await page.getByLabel('Name').fill('Sinta Chat');
  await page.getByLabel('Phone number').fill('0812 5550 1234');
  await send.click();
  await expect(text).toHaveValue(/^Hello Sinta Chat,/);
  await expect(sheet.getByRole('link', { name: 'Open WhatsApp' })).toHaveAttribute('href', /^https:\/\/wa\.me\/6281255501234\?text=Hello%20Sinta%20Chat/);
});
