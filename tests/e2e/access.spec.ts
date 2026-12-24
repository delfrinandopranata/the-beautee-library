import { AUTH, as, logins, salon } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { code } from './salon.ts';

test('a team member signs in with an authenticator and signs out', async ({ page }) => {
  const me = logins().manager;
  await page.goto('/team');
  await expect(page).toHaveURL(/\/team\/login/);
  await checkPage(page);
  await page.getByLabel('Email').fill(me.handle);
  await page.getByLabel('Password').fill(me.password);
  await page.getByLabel('Authenticator code').fill('000000');
  await page.getByRole('button', { name: 'Sign in to the workspace' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  // The invitation already used the current code, so a recovery code signs in without waiting.
  await page.getByLabel('Authenticator code').fill(me.recovery[0] ?? '');
  await page.getByRole('button', { name: 'Sign in to the workspace' }).click();
  await page.getByRole('button', { name: 'Bagus Pratama' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/team\/login/);
});

test('a second setup is refused', async ({ page }) => {
  await page.goto('/setup');
  await expect(page).toHaveURL(/\/team/);
  expect(AUTH && salon().branch && code(logins().owner.secret)).toBeTruthy();
});

test.describe('as owner', () => {
  test.use(as('owner'));
  test('the workspace opens with an outlet picker', async ({ page }) => {
    await page.goto('/team');
    await expect(page.getByRole('combobox', { name: 'Outlet' })).toBeVisible();
    await checkPage(page);
  });
});
