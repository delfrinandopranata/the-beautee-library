import { at, book, member, outlet } from './desk-scene.ts';
import { as } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use({ viewport: { width: 390, height: 844 } });

test('a new client says how they heard about the salon, and reception sees and corrects it (TBL-082, TBL-087)', async ({ page, browser }) => {
  const mark = Date.now().toString(36).slice(-5);
  const v = await book(`Lia Kenal ${mark}`, at(18, '16:15'), 'brows', null);
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  await page.goto(`/visit#${v.token}`);
  const question = page.getByRole('region', { name: 'How did you hear about us?' });
  await expect(question).toBeVisible();
  await checkPage(page);
  await question.getByRole('button', { name: 'Social media' }).click();
  await expect(page.getByText('Thank you, noted.')).toBeVisible();
  await expect(question).toHaveCount(0);
  // The link is not kept on the phone, so it is opened again.
  await page.goto('/');
  await page.goto(`/visit#${v.token}`);
  await expect(page.getByRole('button', { name: 'Cancel the visit' })).toBeVisible();
  await expect(question).toHaveCount(0);

  const context = await browser.newContext({ storageState: as('desk').storageState, viewport: { width: 390, height: 844 } });
  const team = await context.newPage();
  const { client } = await (await member('desk')).get(`${outlet()}/visits/${v.id}`);
  await team.goto(`/team/clients/${client.id}`);
  await expect(team.getByText('Heard about the salon from')).toBeVisible();
  await expect(team.getByText('Social media')).toBeVisible();
  await team.getByRole('button', { name: 'Edit contact' }).click();
  await team.getByRole('dialog').getByLabel('Heard about the salon from').selectOption('Friends or family');
  await checkPage(team);
  await team.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(team.getByRole('dialog')).toHaveCount(0);
  await expect(team.getByText('Friends or family')).toBeVisible();
  await context.close();
});
