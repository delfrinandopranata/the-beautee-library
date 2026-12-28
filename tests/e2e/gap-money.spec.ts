import { as } from './env.ts';
import { bill, colleague, doneVisit, ensureDrawer, findClient, plan as line, outlet, pay, person, storedValue } from './finance-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.describe('the owner', () => {
  test.use(as('owner'));
  test('TBL-063: till settings say that a person checks every payment', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto('/team/till-settings');
    await expect(page.getByText('Automatic confirmation is off')).toBeVisible();
    await checkPage(page);
  });
});

test.describe('reception', () => {
  test.use(as('desk'));
  test('TBL-070: a renewal for a paused membership cannot be issued', async ({ page }) => {
    await storedValue(true);
    await ensureDrawer();
    const manager = await person('manager');
    // A membership counts in every outlet, so its plan is the owner's to make.
    const owner = await person('owner');
    const { id: planId } = await owner.post('/v1/plans', {
      kind: 'membership',
      nameId: 'Anggota jeda',
      nameEn: 'Paused member',
      price: 200_000,
      periodDays: 30,
      serviceDiscountBps: 1000,
      termsId: 'Berlaku 30 hari.',
      termsEn: 'Valid for 30 days.',
    });
    await owner.post(`/v1/plans/${planId}/state`, { kind: 'membership', state: 'active' });
    const v = await doneVisit(await colleague('Jeda Kasir'), 'Nita Paused');
    const clientId = await findClient('Nita Paused');
    await pay((await bill([], { visitId: v.id })).id, 'cash');
    await pay((await bill([line('membership', planId)], { clientId })).id, 'cash');
    const [mine] = (await manager.get(`${outlet()}/prepaid/${clientId}`)).memberships;
    await manager.post(`${outlet()}/memberships/${mine.id}/state`, { action: 'freeze', reason: 'Travelling', version: mine.version });
    const desk = await person('desk');
    const { id } = await desk.post(`${outlet()}/sales`, { visitId: null });
    const s = await desk.get(`${outlet()}/sales/${id}`);
    await desk.put(`${outlet()}/sales/${id}/cart`, { clientId, lines: [line('membership', planId)], splits: {}, promo: null, tips: [], discounts: [], version: s.version });
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto(`/team/till/${id}`);
    await expect(page.getByText('This client’s membership is paused. Resume it before renewing.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Issue the bill' }).first()).toBeDisabled();
    await checkPage(page);
  });
});

test.describe('a manager', () => {
  test.use(as('manager'));
  test('TBL-016: sharing a job says who and how much is missing', async ({ page }) => {
    const who = await colleague('Bagi Kerja');
    const v = await doneVisit(who, 'Klien Bagi');
    const { id } = await (await person('desk')).post(`${outlet()}/sales`, { visitId: v.id });
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto(`/team/till/${id}`);
    await page.getByRole('button', { name: 'Actions for Haircut' }).first().click();
    await page.getByRole('menuitem', { name: 'Who worked on this' }).click();
    const sheet = page.getByRole('dialog');
    const save = sheet.getByRole('button', { name: 'Save shares' });
    const people = sheet.getByLabel('Person');
    await people.first().selectOption('');
    await save.click();
    await expect(people.first()).toBeFocused();
    await expect(people.first()).toHaveAccessibleDescription('Choose one.');
    await people.first().selectOption({ label: who.name });
    await sheet.getByRole('button', { name: 'Add a person' }).click();
    await people.nth(1).selectOption({ label: who.name });
    await save.click();
    await expect(people.nth(1)).toHaveAccessibleDescription('This person is already on this list.');
    await people.nth(1).selectOption('');
    await sheet.getByLabel('Share').first().fill('0');
    await save.click();
    await expect(sheet.getByLabel('Share').first()).toHaveAccessibleDescription('Enter a number from 1 to 10,000.');
    await checkPage(page);
    await sheet.getByLabel('Share').first().fill('2');
    await save.click();
    await expect(sheet).toBeHidden();
  });
});
