import { checkPage, expect, test } from './fixtures.ts';

test('TBL-041 a guest copies the private link after booking and opens the visit with it later', async ({ page, context, browser }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await page.getByRole('link', { name: /Haircut/ }).click();
  await page.getByRole('link', { name: 'Book this service' }).click();
  await page.getByRole('button', { name: 'Find a time' }).filter({ visible: true }).click();
  await page.getByRole('button', { name: 'Next week' }).click();
  await page.getByRole('radiogroup', { name: 'Start time' }).getByRole('radio').first().click();
  await page.getByRole('button', { name: /^Take / }).click();
  await page.getByLabel('Name', { exact: true }).fill('Tamu Tautan');
  await page.getByLabel('Phone number').fill('0812 0000 4321');
  await page.getByRole('checkbox', { name: 'I accept the price and the visit terms' }).click();
  await page.getByRole('button', { name: 'Confirm visit' }).click();
  await expect(page).toHaveURL(/\/visit$/);
  await expect(page.getByText('Keep your private link')).toBeVisible();
  const code = (
    await page
      .getByText(/^Booking code/)
      .first()
      .innerText()
  ).trim();
  await checkPage(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await checkPage(page);
  await page.getByRole('button', { name: 'Copy the link' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(/\/visit#[\w-]{43}$/);

  // The page itself forgets the link, so the copy is what counts.
  await page.reload();
  await expect(page.getByText('Open the link from your message again')).toBeVisible();
  const other = await browser.newContext({ locale: 'en-GB' });
  const later = await other.newPage();
  await later.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  await later.goto(link);
  await expect(later.getByText(code).first()).toBeVisible();
  // Someone who opened the link already has it.
  await expect(later.getByText('Keep your private link')).toHaveCount(0);
  await other.close();
});
