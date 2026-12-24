import { readFileSync } from 'node:fs';
import { enter } from './care-scene.ts';
import { expect, test } from './fixtures.ts';
import { agree, type Colleague, checkQuiet, client, clientOf, colleague, finished, outlet, person, tickUntil } from './relations-scene.ts';

let who: Colleague;
test.beforeAll(async () => {
  who = await colleague(`Laras Data ${Date.now()}`);
});
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.getItem('tbl.locale') ?? localStorage.setItem('tbl.locale', 'en'));
});

test('anyone can read what is stored, with the notice that the text still needs a review (TBL-091)', async ({ page }) => {
  await page.goto('/privacy');
  await expect(page.getByRole('heading', { name: 'Your data at our salon' })).toBeVisible();
  await expect(page.getByText('This text has not been reviewed')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in or create an account' })).toBeVisible();
  await checkQuiet(page);
});

test('a client sees and downloads their data, changes consent, and asks for deletion (TBL-091)', async ({ page }) => {
  const v = await finished(who, 'Citra Pribadi');
  await finished(who, 'Orang Asing');
  await enter(page, await client('Citra Pribadi', v));
  await page.goto('/privacy');
  await page.getByRole('button', { name: 'Allow: Offers and follow-ups' }).click();
  await expect(page.getByRole('button', { name: 'Withdraw: Offers and follow-ups' })).toBeVisible();
  await page.getByRole('button', { name: 'Withdraw: Offers and follow-ups' }).click();
  await expect(page.getByRole('button', { name: 'Allow: Offers and follow-ups' })).toBeVisible();
  await page.getByRole('button', { name: 'Add my birthday' }).click();
  await page.getByLabel('Day', { exact: true }).selectOption('29');
  await page.getByLabel('Month').selectOption('2');
  await page.getByRole('button', { name: 'Save and allow' }).click();
  await expect(page.getByText('29 February')).toBeVisible();

  await page.getByRole('button', { name: 'Show my data' }).click();
  await page.getByText(/^Visits \(1\)$/).click();
  await expect(page.getByText('Haircut').first()).toBeVisible();
  await checkQuiet(page);
  const wait = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download as a file' }).click();
  const text = readFileSync(await (await wait).path(), 'utf8');
  expect(text).toContain(v.code);
  expect(text).not.toContain('Orang Asing');

  await page.getByText('Delete my data', { exact: true }).click();
  await expect(page.getByText(/^Deletion cannot be undone/)).toBeVisible();
  await page.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText(/We aim to answer by/)).toBeVisible();
  await checkQuiet(page);
  await page.getByRole('button', { name: 'Take back request' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Take back request' }).click();
  await expect(page.getByText('You took it back.')).toBeVisible();
});

test('the link in a message stops offers without signing in (TBL-084)', async ({ page }) => {
  test.slow();
  const v = await finished(who, 'Nadia Berhenti');
  const id = await clientOf(v);
  await agree(id);
  const manager = await person('manager');
  const tag = `henti-${Date.now().toString(36)}`;
  await manager.put(`${outlet()}/clients/${id}/tags`, { tags: [tag] });
  const { version, gapDays, referral, rules } = await manager.get(`${outlet()}/outreach/settings`);
  await manager.put(`${outlet()}/outreach/settings`, { version, quietFrom: 0, quietTo: 0, gapDays, referral, rules });
  const campaign = {
    kind: 'offer',
    segment: { seenWithin: null, notSeenFor: null, minVisits: 1, serviceId: null, tag },
    minGapDays: 1,
  };
  const c = await manager.post(`${outlet()}/campaigns`, { ...campaign, name: tag, messageId: 'Halo.', messageEn: 'Hello.', promotionId: null, sendAt: null });
  await manager.post(`${outlet()}/campaigns/${c.id}/approve`, { version: 1, seenAudience: 1 });
  let text = '';
  await tickUntil(async () => {
    text = (await manager.get(`${outlet()}/outreach/by-hand`)).items.find((x: { clientId: string }) => x.clientId === id)?.text ?? '';
    return text !== '';
  });
  const token = /#stop=([\w.~-]+)/.exec(text)?.[1] ?? '';
  await page.goto(`/privacy#stop=${token}`);
  await expect(page).toHaveURL(/\/privacy$/);
  await checkQuiet(page);
  await page.getByRole('button', { name: 'Stop these messages' }).click();
  await expect(page.getByText('You will not receive offers or follow-ups')).toBeVisible();
  await checkQuiet(page);
  await page.goto(`/privacy#stop=${'x'.repeat(40)}`);
  await page.reload();
  await expect(page.getByText('This link does not work')).toBeVisible();
});
