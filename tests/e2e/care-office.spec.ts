import { bookVisit, type Colleague, checkScreen, colleague, enter, finishVisit, inTheMorning, outlet, person, startVisit, work } from './care-scene.ts';
import { salon } from './env.ts';
import { expect, test } from './fixtures.ts';

test.describe.configure({ mode: 'serial' });
let me: Colleague;
test.beforeAll(async () => {
  me = await colleague('Anggun Prameswari');
});
test.beforeEach(async ({ page }) => enter(page, await person('manager')));

test('TBL-049 a manager writes a form, tries it, publishes it and asks for it with a service', async ({ page }) => {
  await page.goto('/team/forms');
  await page.getByRole('link', { name: 'New form' }).click();
  await page.getByRole('button', { name: 'Publish' }).click();
  await expect(page.getByText('Add at least one question.')).toBeVisible();
  await expect(page.getByText('Fill this in.')).toHaveCount(2);
  await checkScreen(page);
  await page.getByLabel('Name in Indonesian').fill('Cek balayage');
  await page.getByLabel('Name in English').fill('Balayage check');
  const add = async (id: string, en: string) => {
    await page.getByRole('button', { name: 'Add a question' }).first().click();
    const sheet = page.getByRole('dialog');
    await sheet.getByLabel('Question in Indonesian').fill(id);
    await sheet.getByLabel('Question in English').fill(en);
    return sheet;
  };
  let sheet = await add('Pernah diluruskan?', 'Was it ever straightened?');
  await checkScreen(page);
  await sheet.getByRole('button', { name: 'Use this question' }).click();
  sheet = await add('Kapan terakhir?', 'When was the last time?');
  await sheet.getByRole('radio', { name: 'Free text' }).click();
  await sheet.getByLabel('Show this question').selectOption({ label: 'Was it ever straightened?' });
  await checkScreen(page);
  await sheet.getByRole('button', { name: 'Use this question' }).click();
  // The preview shows a question only when an earlier answer asks for it.
  await expect(page.getByRole('textbox', { name: 'When was the last time?' })).toHaveCount(0);
  await page.getByRole('radio', { name: 'Yes', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'When was the last time?' })).toBeVisible();
  await checkScreen(page);
  await page.getByRole('button', { name: 'Publish' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Publish' }).click();
  await expect(page).toHaveURL(/forms\/balayage-check/);
  await expect(page.getByText(/^In use since/)).toBeVisible();
  await page.goto('/team/forms');
  await page
    .getByRole('listitem')
    .filter({ hasText: 'Balayage' })
    .getByRole('button', { name: /Choose forms/ })
    .click();
  await page.getByRole('dialog').getByRole('checkbox', { name: 'Balayage check' }).click();
  await checkScreen(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByRole('listitem').filter({ hasText: 'Balayage check' })).toHaveCount(2);
  await checkScreen(page);
  await (await person('manager')).put(`/v1/services/${salon().service.balayage}/requirements`, { requirements: [] });
});

test('TBL-060 a complaint gets an owner, a corrective visit that is not a sale, and an outcome', async ({ page }) => {
  const v = await bookVisit('cut', me.staffId, 'Melati Handayani');
  await startVisit(me.api, v);
  await finishVisit(me.api, v);
  await page.goto('/team/cases');
  await page.getByRole('button', { name: 'Record a complaint' }).first().click();
  const add = page.getByRole('dialog');
  await add.getByLabel('Visit code').fill(v.code);
  await add.getByLabel('What is the complaint?').fill('Poni tidak rata');
  await checkScreen(page);
  await add.getByRole('button', { name: 'Save complaint' }).click();
  await expect(page.getByRole('heading', { name: 'Melati Handayani' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute('href', /wa\.me\/62/);
  await page.getByRole('button', { name: 'I will handle this' }).click();
  await expect(page.getByText('In progress')).toBeVisible();
  await expect(page.getByLabel('Owner').locator('option:checked')).toHaveText('Bagus Pratama');
  await checkScreen(page);
  const here = page.url();
  await page.goto('/team/cases');
  await page.getByRole('tab', { name: 'Mine' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: v.code })).toBeVisible();
  await checkScreen(page);
  await page.getByRole('tab', { name: 'Open' }).click();
  await page.goto(here);
  await page.getByRole('button', { name: 'Book a corrective visit' }).click();
  const redo = page.getByRole('dialog');
  await redo
    .getByRole('radio')
    .or(redo.getByRole('button', { name: /^\d\d:\d\d/ }))
    .last()
    .click();
  await checkScreen(page);
  await redo.getByRole('button', { name: 'Book corrective visit' }).click();
  await expect(page.getByText('Corrective visit booked').first()).toBeVisible();
  await checkScreen(page);
  await page.getByRole('button', { name: 'Settle complaint' }).click();
  await page.getByRole('dialog').getByLabel('Outcome').fill('Dirapikan tanpa biaya');
  await page.getByRole('dialog').getByRole('button', { name: 'Settle complaint' }).click();
  await expect(page.getByText('Dirapikan tanpa biaya')).toBeVisible();
  await expect(page.getByText(/^Settled by /)).toBeVisible();
  await checkScreen(page);

  await page.getByRole('button', { name: 'Open again' }).click();
  await page.getByRole('dialog').getByLabel('Why is it open again?').fill('Masih tidak rata');
  await checkScreen(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Open again' }).click();
  await expect(page.getByText('In progress')).toBeVisible();
  const notes = page.getByRole('listitem');
  await expect(notes.filter({ hasText: 'Dirapikan tanpa biaya' })).toBeVisible();
  await expect(notes.filter({ hasText: 'Masih tidak rata' })).toBeVisible();
});

test('TBL-060 reception hears how a complaint it wrote down was settled', async ({ page }) => {
  const v = await bookVisit('cut', me.staffId, 'Ratih Kusuma');
  await startVisit(me.api, v);
  await finishVisit(me.api, v);
  const { id } = await (await person('desk')).post(`${outlet()}/cases`, { visitCode: v.code, summary: 'Warna tidak sesuai' });
  // A manager finds the complaint through the bell.
  await page.goto('/team');
  await page.getByRole('button', { name: 'Notices' }).click();
  await page.getByText(`There is a complaint about visit ${v.code}. Nobody has it yet.`).click();
  await expect(page).toHaveURL(new RegExp(`/team/cases/${id}$`));
  await page.getByRole('button', { name: 'Settle complaint' }).click();
  await page.getByRole('dialog').getByLabel('Outcome').fill('Diwarnai ulang hari Kamis');
  await page.getByRole('dialog').getByRole('button', { name: 'Settle complaint' }).click();
  await expect(page.getByText('Diwarnai ulang hari Kamis')).toBeVisible();

  await enter(page, await person('desk'));
  await page.goto('/team');
  await page.getByRole('button', { name: 'Notices' }).click();
  await page.getByText(`The complaint about visit ${v.code} that you recorded is settled.`).click();
  await expect(page.getByRole('tab', { name: 'Settled' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('listitem').filter({ hasText: v.code })).toContainText('Diwarnai ulang hari Kamis');
  await checkScreen(page);
  await page.getByRole('tab', { name: 'Open' }).click();
  await expect(page.getByRole('tab', { name: 'Open' })).toHaveAttribute('aria-selected', 'true');
});

test('TBL-055 access to a record is given for a purpose and a time, and ends when told', async ({ page, browser }) => {
  const v = await bookVisit('cut', me.staffId, 'Saraswati Dewi');
  await startVisit(me.api, v);
  await me.api.post(`${outlet()}/care/visits/${v.id}/notes`, { kind: 'note', body: 'Kulit kepala sensitif' });
  const { clientId } = await work(me.api, v);
  await page.goto('/team/record-access');
  await page.getByRole('button', { name: 'Give access' }).first().click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('For whom').selectOption({ label: 'Mira' });
  await sheet.getByLabel('Visit code').fill(v.code);
  await sheet.getByLabel('What for').fill('Menangani keluhan');
  await checkScreen(page);
  await sheet.getByRole('button', { name: 'Give temporary access' }).click();
  await expect(page.getByText('Mira for the records of Saraswati Dewi')).toBeVisible();
  await checkScreen(page);

  const context = await browser.newContext();
  const reader = await context.newPage();
  await enter(reader, await person('mira'));
  await reader.goto(`/team/care/clients/${clientId}`);
  await expect(reader.getByText('Kulit kepala sensitif')).toBeVisible();
  await expect(reader.getByRole('button', { name: 'Correct' })).toHaveCount(0);
  await checkScreen(reader);
  await page.getByRole('button', { name: /^End access/ }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'End access' }).click();
  await expect(page.getByText('Access ended')).toBeVisible();
  await reader.reload();
  await expect(reader.getByText('Kulit kepala sensitif')).toHaveCount(0);
  await context.close();
  await finishVisit(me.api, v);
});

test('TBL-054 a delay lists the next guest and moves them only after a choice', async ({ page }) => {
  await inTheMorning('Anggun Pagi', async ({ me, manager }) => {
    await enter(page, manager);
    const first = await bookVisit('cut', me.staffId, 'Lestari Ningsih');
    const next = await bookVisit('cut', me.staffId, 'Hana Oktaviani', 60);
    await startVisit(me.api, first);
    const starts = (await work(me.api, next)).starts;
    const r = await me.api.post(`${outlet()}/care/visits/${first.id}/extend`, { minutes: 60, version: (await work(me.api, first)).version });
    expect(r.extended).toBe(false);
    expect((await work(me.api, next)).starts).toBe(starts);
    await page.goto('/team/delays');
    await expect(page.getByText(new RegExp(`${next.code}`)).first()).toBeVisible();
    await checkScreen(page);
    await page
      .getByRole('button', { name: /Find a solution/ })
      .first()
      .click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByText('Choices that are really free')).toBeVisible();
    await checkScreen(page);
    await sheet.getByRole('button', { name: 'Save the guest’s choice' }).click();
    await expect(sheet.getByRole('radiogroup')).toHaveAccessibleDescription('Choose one.');
    await expect(sheet.getByRole('radio').first()).toBeFocused();
    await checkScreen(page);
    await sheet.getByRole('radio').first().click();
    await sheet.getByRole('button', { name: 'Save the guest’s choice' }).click();
    await expect(page.getByText('The guest’s visit was updated')).toBeVisible();
    await finishVisit(me.api, first);
  });
});
