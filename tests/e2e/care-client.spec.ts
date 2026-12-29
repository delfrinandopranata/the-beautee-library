import {
  arriveVisit,
  ask,
  bookVisit,
  type Colleague,
  checkScreen,
  colleague,
  enter,
  finishVisit,
  inTheMorning,
  morningForAll,
  morningOver,
  outlet,
  ownService,
  person,
  publishForm,
  startVisit,
  type Visit,
  work,
} from './care-scene.ts';
import { expect, expectUncovered, test } from './fixtures.ts';
import { PASSWORD } from './salon.ts';

test.describe.configure({ mode: 'serial' });
let me: Colleague;
let service: string;
test.beforeAll(async () => {
  // Visits half an hour from now would pass midnight in the salon's evening.
  me = (await morningForAll('Wulan Safitri')).me;
  await (await person('owner')).put(`${outlet()}/features`, { feature: 'photos', enabled: true });
  service = await ownService(me, 'Gel nail care', 60);
});
test.afterAll(morningOver);

const form = () =>
  publishForm(
    'cek-kuku',
    'Cek kuku',
    'Nail check',
    [
      ask('allergy', 'Pernah alergi gel?', 'Have you ever reacted to gel?', { flag: ['yes'] }),
      { id: 'which', type: 'text', label_id: 'Apa yang terjadi?', label_en: 'What happened?', required: true, flag: ['any'], show_if: { question: 'allergy', value: 'yes' } },
    ],
    [service],
  );

test('TBL-049 TBL-050 a client answers at home on a phone and may refuse photos', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  await form();
  const v = await bookVisit(service, me.staffId, 'Ratna Sari', 30);
  await page.goto(`/visit#${v.token}`);
  await expect(page.getByRole('heading', { name: 'Before your treatment' })).toBeVisible();
  await page.getByRole('button', { name: 'Fill in' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Send answers' }).click();
  await expect(sheet.getByText('This question needs an answer.')).toBeVisible();
  await expect(sheet.getByRole('radio', { name: 'Yes' })).toBeFocused();
  await expect(sheet.getByLabel('What happened?')).toHaveCount(0);
  await sheet.getByRole('radio', { name: 'Yes' }).click();
  // A chosen answer is work too, so closing by accident asks first.
  await page.keyboard.press('Escape');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Back' }).click();
  await expect(sheet.getByRole('radio', { name: 'Yes' })).toBeChecked();
  await sheet.getByLabel('What happened?').fill('Kemerahan di dua jari');
  await expect(sheet.getByLabel('What happened?')).toHaveValue('Kemerahan di dua jari');
  await checkScreen(page);
  await sheet.getByRole('button', { name: 'Send answers' }).click();
  await expect(page.getByText('Your practitioner will read it before starting.', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: /^Update answers/ }).click();
  await expect(sheet.getByText('Your earlier answers are not shown', { exact: false })).toBeVisible();
  await expect(sheet.getByRole('radio', { name: 'Yes' })).not.toBeChecked();
  await checkScreen(page);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Do not allow.*Private photos/ }).click();
  await expect(page.getByText(/^Not allowed/)).toBeVisible();
  await checkScreen(page);

  await arriveVisit(v);
  await enter(page, me.api);
  await page.goto(`/team/care/${v.id}`);
  await page.getByRole('button', { name: 'Review answers' }).click();
  await page.getByRole('radio', { name: 'I have reviewed this' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'I have reviewed this' }).click();
  await page.getByRole('button', { name: 'Start the treatment' }).click();
  await expect(page.getByRole('button', { name: 'Finish hands-on' })).toBeVisible();
  await finishVisit(me.api, v);
});

test('TBL-058 the client declines one extra and agrees to another', async ({ page, browser }) => {
  await inTheMorning('Wulan Pagi', async ({ me }) => {
    const v = await bookVisit('colour', me.staffId, 'Kirana Putri');
    await startVisit(me.api, v);
    await enter(page, me.api);
    const offer = async () => {
      await page.goto(`/team/care/${v.id}`);
      await page.getByRole('button', { name: 'Offer an extra' }).click();
      await page.getByRole('radio', { name: /^Gloss/ }).click();
      await checkScreen(page);
      await page.getByRole('button', { name: 'Send offer' }).click();
      await expect(page.getByText('Waiting for the client')).toBeVisible();
    };
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const phone = await context.newPage();
    await phone.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
    const before = await work(me.api, v);
    await offer();
    await phone.goto(`/visit#${v.token}`);
    await expect(phone.getByText('Rp120.000 more')).toBeVisible();
    await checkScreen(phone);
    await phone.getByRole('button', { name: 'No, thank you' }).click();
    await expect(phone.getByText('Declined')).toBeVisible();
    let now = await work(me.api, v);
    expect([now.price.total, now.ends]).toEqual([before.price.total, before.ends]);
    await offer();
    // The page drops the private link from its address, so it is opened again from the message.
    await phone.goto('about:blank');
    await phone.goto(`/visit#${v.token}`);
    await phone.getByRole('button', { name: 'Agree', exact: true }).click();
    await expect(phone.getByText('Agreed')).toBeVisible();
    now = await work(me.api, v);
    expect(now.price.total).toBe(before.price.total + 120_000);
    await context.close();
    await finishVisit(me.api, v);
  });
});

test('the client fills in on the salon device, and giving it back needs the password', async ({ page }) => {
  let v: Visit | null = null;
  await form();
  v = await bookVisit(service, me.staffId, 'Gita Rahayu', 45);
  await arriveVisit(v);
  await enter(page, me.api);
  await page.goto(`/team/care/${v.id}`);
  await page.getByRole('link', { name: 'Give to the client' }).click();
  await expect(page.getByRole('heading', { name: 'For you to fill in' })).toBeVisible();
  // A client who reads another language must see this on the smallest phone, without scrolling sideways.
  const screen = page.viewportSize() ?? { width: 1280, height: 720 };
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(page.getByRole('button', { name: 'Language, Appearance' })).toBeInViewport({ ratio: 1 });
  await expectUncovered(page.getByRole('button', { name: 'Done and lock' }));
  await page.setViewportSize(screen);
  await page.getByRole('button', { name: /^Fill in.*Nail check/ }).click();
  await page.getByRole('radio', { name: 'No', exact: true }).click();
  await checkScreen(page);
  await page.getByRole('button', { name: 'Send answers' }).click();
  await expect(page.getByText('Thank you, your answers were sent')).toBeVisible();
  await checkScreen(page);
  // Leaving in any other way also locks.
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'The workspace is locked' })).toBeVisible();
  await expect(page.getByText('Gita Rahayu')).toHaveCount(0);
  await checkScreen(page);
  await expect.poll(async () => (await page.request.get(`${outlet()}/my-day`)).status()).toBe(423);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'The workspace is locked' })).toBeVisible();
  await page.getByLabel('Password').fill('bukan kata sandi ini');
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByRole('alert')).toContainText('The password does not match');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Unlock' }).click();
  await expect(page.getByText('Gita Rahayu')).toBeVisible();
  await expect(page.getByText('Needs review')).toBeVisible();
  await (await person('desk')).get(`${outlet()}/visits/${v.id}/client-care`);
});

test('the workspace locks when it is left alone', async ({ page }) => {
  const other = await colleague('Puspa Melati');
  await enter(page, other.api);
  await page.clock.install();
  await page.goto('/team/my-day');
  await expect(page.getByRole('heading', { name: 'My day' })).toBeVisible();
  await page.clock.runFor(4 * 60_000);
  await expect(page.getByRole('heading', { name: 'My day' })).toBeVisible();
  await page.clock.runFor(70_000);
  await expect(page.getByRole('heading', { name: 'The workspace is locked' })).toBeVisible();
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => !k.startsWith('tbl.')))).toEqual([]);
});

test('TBL-049 a form with several open questions lists them above', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  const lashes = await colleague('Sekar Lashes');
  const own = await ownService(lashes, 'Lash lift', 60);
  await publishForm(
    'cek-mata',
    'Cek mata',
    'Eye check',
    [
      ask('lens', 'Memakai lensa kontak?', 'Do you wear contact lenses?', {}),
      ask('drops', 'Memakai obat tetes mata?', 'Do you use eye drops?', {}),
      ask('surgery', 'Pernah operasi mata?', 'Have you had eye surgery?', {}),
    ],
    [own],
  );
  const v = await bookVisit(own, lashes.staffId, 'Ratna Mata', 30);
  await page.goto(`/visit#${v.token}`);
  await page.getByRole('button', { name: 'Fill in' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Send answers' }).click();
  const list = sheet.getByRole('group', { name: 'Complete these parts first' });
  await expect(list).toBeFocused();
  await list.getByRole('button', { name: 'Have you had eye surgery?' }).click();
  const surgery = sheet.getByRole('radiogroup', { name: 'Have you had eye surgery?' });
  await expect(surgery.getByRole('radio', { name: 'Yes' })).toBeFocused();
  await expect(surgery.getByRole('radio', { name: 'Yes' })).toBeInViewport({ ratio: 1 });
  await surgery.getByRole('radio', { name: 'No' }).click();
  await expect(list.getByRole('button', { name: 'Have you had eye surgery? complete' })).toBeAttached();
  await checkScreen(page);
});
