import type { Page } from '@playwright/test';
import { colleague, enter, person } from './care-scene.ts';
import { AUTH, as, logins, salon } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { code, PASSWORD } from './salon.ts';

test('a team member signs in with an authenticator and signs out', async ({ page }) => {
  const me = logins().manager;
  await page.goto('/team');
  await expect(page).toHaveURL(/\/team\/login/);
  await checkPage(page);
  await page.getByLabel('Email').fill(me.handle);
  await page.getByLabel('Password').fill(me.password);
  const look = page.getByRole('button', { name: 'Show what is typed' });
  await expect(page.getByLabel('Password')).toHaveAttribute('type', 'password');
  await look.click();
  await expect(look).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Password')).toHaveAttribute('type', 'text');
  await expect(page.getByLabel('Password')).toHaveValue(me.password);
  await checkPage(page);
  await look.click();
  await expect(page.getByLabel('Password')).toHaveAttribute('type', 'password');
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

/** A code that this account has not used yet. Each one is accepted once. */
const nextCode = async (secret: string, used: string) => {
  await expect.poll(() => code(secret), { timeout: 35_000 }).not.toBe(used);
  return code(secret);
};

test('someone who lost their authenticator connects a new one with a link and their password', async ({ page, browser }) => {
  test.setTimeout(120_000);
  const who = await colleague(`Tari ${Date.now() % 10_000}`);
  await enter(page, await person('owner'));
  await page.goto('/team/access');
  await page.getByRole('button', { name: `Manage account of ${who.name}` }).click();
  await page.getByRole('menuitem', { name: 'New authenticator link' }).click();
  const link = page.getByRole('dialog', { name: 'New authenticator link' });
  const url = await link.getByLabel('Link', { exact: true }).inputValue();
  await checkPage(page);

  const context = await browser.newContext({ serviceWorkers: 'block' });
  const phone = await context.newPage();
  await phone.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  await phone.goto(url);
  await expect(phone.getByRole('heading', { name: 'New authenticator', level: 1 })).toBeVisible();
  await checkPage(phone);
  const secret = ((await phone.locator('code').textContent()) ?? '').replace(/\s/g, '');
  await phone.getByLabel('Password').fill('not the right one 1');
  await phone.getByLabel('Authenticator code').fill(code(secret));
  await phone.getByRole('button', { name: 'Connect authenticator' }).click();
  await expect(phone.getByLabel('Password')).toHaveAttribute('aria-invalid', 'true');
  await phone.getByLabel('Password').fill(PASSWORD);
  await phone.getByLabel('Authenticator code').fill(code(secret));
  await phone.getByRole('button', { name: 'Connect authenticator' }).click();
  await expect(phone.getByRole('checkbox')).toBeVisible();
  await checkPage(phone);
  await phone.getByRole('checkbox').check();
  await phone.getByRole('button', { name: 'Sign in to the workspace' }).click();
  await expect(phone).toHaveURL(/\/team\/login/);
  // The old session ended with the old authenticator.
  await expect(who.api.get('/v1/me/sessions')).rejects.toThrow('401');
  await context.close();
});

test('someone moves their authenticator to a new phone while signed in', async ({ page }) => {
  test.setTimeout(120_000);
  const who = await colleague(`Wulan ${Date.now() % 10_000}`);
  await enter(page, who.api);
  await page.goto('/team/security');
  await page.getByRole('button', { name: 'Change authenticator' }).click();
  await checkPage(page);
  const secret = ((await page.locator('code').textContent()) ?? '').replace(/\s/g, '');
  await page.getByLabel('Code from your current authenticator').fill('AAAA-AAAA');
  await page.getByLabel('Authenticator code').last().fill(code(secret));
  await page.getByRole('button', { name: 'Connect authenticator' }).click();
  await expect(page.getByLabel('Code from your current authenticator')).toHaveAttribute('aria-invalid', 'true');
  await page.getByLabel('Code from your current authenticator').fill(await nextCode(who.secret, who.used));
  await page.getByLabel('Authenticator code').last().fill(code(secret));
  await page.getByRole('button', { name: 'Connect authenticator' }).click();
  await expect(page.getByRole('heading', { name: 'Keep your recovery codes' })).toBeVisible();
  await checkPage(page);
});

test.describe('when the session ends by itself', () => {
  test.use(as('manager'));
  const REASON = 'Repair of the basin, the plumber comes at ten';

  /** The recovery codes are used once each: the first one belongs to the test of signing in. */
  const signIn = async (page: Page, who: 'manager' | 'desk', used: number) => {
    const me = logins()[who];
    const ask = page.getByRole('dialog', { name: 'Sign in again' });
    await ask.getByLabel('Email').fill(me.handle);
    await ask.getByLabel('Password').fill(me.password);
    await ask.getByLabel('Authenticator code').fill(me.recovery[used] ?? '');
    await ask.getByRole('button', { name: 'Sign in to the workspace' }).click();
    await expect(ask).toBeHidden();
  };
  const write = async (page: Page) => {
    await page.goto('/team/calendar');
    await page.getByRole('button', { name: 'Block time' }).click();
    await page.getByRole('dialog', { name: 'Block time' }).getByLabel('Reason').fill(REASON);
    await page.context().clearCookies();
  };

  test('TBL-006 the same person signs in over the page and finds what they wrote', async ({ page }) => {
    await write(page);
    const panel = page.getByRole('dialog', { name: 'Block time' });
    await panel.getByRole('combobox').first().selectOption({ index: 1 });
    await panel.locator('button[type=submit]').click();
    await expect(page.getByRole('dialog', { name: 'Sign in again' })).toBeVisible();
    await expect(page.getByLabel('Email')).toBeFocused();
    await page.keyboard.press('Escape');
    await checkPage(page);
    await signIn(page, 'manager', 1);
    await expect(page).toHaveURL(/\/team\/calendar/);
    await expect(panel.getByLabel('Reason')).toHaveValue(REASON);
  });

  test('TBL-006 another person who signs in there finds nothing of it', async ({ page }) => {
    await write(page);
    // Coming back to the page after a while looks at the session again.
    await page.clock.install();
    await page.clock.fastForward(61_000);
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })));
    await signIn(page, 'desk', 1);
    await expect(page.getByRole('heading', { level: 1, name: 'Calendar' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Nadia Putri' })).toBeVisible();
    await expect(page.getByLabel('Reason')).toHaveCount(0);
    expect(await page.content()).not.toContain(REASON);
  });
});
