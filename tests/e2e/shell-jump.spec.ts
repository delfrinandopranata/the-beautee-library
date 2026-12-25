import { at, book } from './desk-scene.ts';
import { as } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';

const field = 'Page, task, visit or client';

test.describe('reception', () => {
  test.use(as('desk'));

  test('Go to opens a page from the keyboard, and focus ends on its heading', async ({ page }) => {
    await page.goto('/team/arrivals');
    await expect(page.getByRole('heading', { level: 1, name: 'Arrivals' })).toBeVisible();
    await page.keyboard.press('Control+k');
    const box = page.getByRole('combobox', { name: field });
    await expect(box).toBeFocused();
    await checkPage(page);
    await box.fill('cash dr');
    await expect(page.getByRole('option')).toHaveCount(2);
    await expect(page.getByRole('option', { name: 'Cash drawer' })).toHaveAttribute('aria-selected', 'true');
    // The last choice looks for a person with that name, and the arrows go round.
    await box.press('ArrowUp');
    await expect(page.getByRole('option', { name: 'Look for “cash dr” in visits and clients' })).toHaveAttribute('aria-selected', 'true');
    await box.press('ArrowDown');
    await box.press('Enter');
    await expect(page).toHaveURL(/\/team\/drawer$/);
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('Go to finds a client by name and a visit by its code', async ({ page }) => {
    const v = await book('Zefanya Lompat', at(17, '10:00'), 'brows', 'sinta');
    await page.goto('/team/arrivals');
    await page.getByRole('button', { name: 'Go to', exact: true }).click();
    const box = page.getByRole('combobox', { name: field });
    await box.fill('zefanya');
    await box.press('Enter');
    await expect(page.getByRole('option', { name: 'Zefanya Lompat' })).toHaveAttribute('aria-selected', 'true');
    await checkPage(page);
    // Nothing about a client goes into the address.
    expect(page.url()).not.toContain('zefanya');
    await box.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: 'Zefanya Lompat' })).toBeVisible();

    await page.keyboard.press('Control+k');
    await expect(box).toHaveValue('');
    await box.fill(v.code);
    await box.press('Enter');
    await page.getByRole('option', { name: v.code }).click();
    await expect(page).toHaveURL(new RegExp(`visit=${v.id}`));
    await expect(page.getByRole('dialog').getByText('Zefanya Lompat').first()).toBeVisible();
  });

  test('a search that fails says so and can be tried again', async ({ page }) => {
    await page.goto('/team/arrivals');
    await page.route('**/desk/find', (r) => r.fulfill({ status: 500, json: { code: 'internal_error', requestId: 'req_test' } }));
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.keyboard.press('Control+k');
    const box = page.getByRole('combobox', { name: field });
    await box.fill('zzyx');
    await box.press('Enter');
    await expect(page.getByRole('alert')).toBeVisible();
    await page.unroute('**/desk/find');
    await box.press('Enter');
    await expect(page.getByRole('dialog').getByText('No match.')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('the shortcut stays closed over the page that a client is reading', async ({ page }) => {
    const v = await book('Yuanita Layar', at(17, '13:00'), 'brows', 'sinta');
    await page.goto(`/team/care/${v.id}/client`);
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('combobox', { name: field })).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(1);
  });

  test('on a phone the menu can be searched', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto('/team/arrivals');
    await page.getByRole('button', { name: 'Menu' }).click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await expect(menu.getByRole('link', { name: 'Waiting list' })).toBeVisible();
    await checkPage(page);
    await menu.getByRole('combobox', { name: field }).fill('wait');
    await expect(menu.getByRole('link')).toHaveCount(0);
    await checkPage(page);
    await menu.getByRole('option', { name: 'Waiting list' }).click();
    await expect(page).toHaveURL(/\/team\/waitlist$/);
    await expect(menu).toHaveCount(0);
  });
});

test.describe('a practitioner', () => {
  test.use(as('practitioner'));

  test('Go to offers only what the role may open', async ({ page }) => {
    await page.goto('/team/my-day');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.keyboard.press('Control+k');
    const box = page.getByRole('combobox', { name: /^Page/ });
    await box.fill('ledger');
    await expect(page.getByRole('option', { name: 'Ledger' })).toHaveCount(0);
    await box.fill('my d');
    await expect(page.getByRole('option', { name: 'My day' })).toBeVisible();
    await expect(page.getByRole('option', { name: 'New visit' })).toHaveCount(0);
  });
});
