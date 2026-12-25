import type { Page } from '@playwright/test';
import { as } from './env.ts';
import { bill, bookVisit, colleague, findClient, product, retail } from './finance-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';

/** Reads that match get no answer while the wifi itself stays on, so the browser still counts as online. */
async function cut(page: Page, path: RegExp) {
  let down = true;
  await page.route(path, (r) => (down && r.request().method() === 'GET' ? r.abort('connectionreset') : r.fallback()));
  return () => {
    down = false;
  };
}

test.describe('reception', () => {
  test.use(as('desk'));

  test('TBL-093 a list that can no longer refresh says from when it is', async ({ page }) => {
    await bookVisit('cut', (await colleague('Sari Lama')).staffId, 'Kartika Lama', 60);
    await page.clock.install();
    await page.goto('/team/arrivals');
    const row = page.getByRole('listitem').filter({ hasText: 'Kartika Lama' });
    await expect(row).toBeVisible();
    const strip = page.getByText(/New information could not be loaded\. What you see is from .+, \d\d:\d\d\./);
    await expect(strip).toBeHidden();
    const back = await cut(page, /\/v1\//);
    // The list asks again every minute, and twice more before it gives up.
    for (let n = 0; n < 5 && !(await strip.isVisible()); n++) await page.clock.runFor(30_000);
    await expect(strip).toBeVisible();
    await expect(row).toBeVisible();
    await checkPage(page);
    back();
    await strip.getByRole('button', { name: 'Try again' }).click();
    await expect(strip).toBeHidden();
    await expect(row).toBeVisible();
  });

  test('TBL-093 credit of a client that cannot be loaded at the till is not taken for no credit', async ({ page }) => {
    await bookVisit('cut', (await colleague('Sari Saldo')).staffId, 'Melati Saldo', 60);
    const b = await bill([product(await retail('Sisir saldo', 45_000))], { clientId: await findClient('Melati Saldo') });
    const back = await cut(page, /\/prepaid\//);
    await page.goto(`/team/till/${b.id}`);
    await page.getByRole('button', { name: 'Credit' }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByText('Melati Saldo’s credit could not be loaded')).toBeVisible({ timeout: 10_000 });
    await checkPage(page);
    back();
    await sheet.getByRole('button', { name: 'Try again' }).click();
    await expect(sheet.getByText('could not be loaded')).toBeHidden();
    await expect(sheet.getByLabel('Gift code')).toBeVisible();
  });
});

test.describe('the owner', () => {
  test.use(as('owner'));

  test('TBL-093 a campaign whose lists cannot be loaded says so', async ({ page }) => {
    await page.goto('/team/marketing');
    const back = await cut(page, /\/(promotions|client-tags|desk\/services)$/);
    await page.getByRole('button', { name: 'New campaign' }).click();
    const sheet = page.getByRole('dialog', { name: 'New campaign' });
    await expect(sheet.getByText('Discount code could not be loaded')).toBeVisible({ timeout: 10_000 });
    await expect(sheet.getByText('Tags could not be loaded')).toBeVisible();
    await checkPage(page);
    back();
    for (const part of ['Discount code', 'Tags', 'Services']) {
      const failed = sheet.getByText(`${part} could not be loaded`);
      if (await failed.isVisible())
        await sheet
          .locator('[role=alert],[role=status]')
          .filter({ has: page.getByText(`${part} could not be loaded`) })
          .getByRole('button', { name: 'Try again' })
          .click();
      await expect(failed).toBeHidden();
    }
  });
});
