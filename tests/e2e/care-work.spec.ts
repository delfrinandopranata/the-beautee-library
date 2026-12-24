import {
  arriveVisit,
  ask,
  bookVisit,
  type Colleague,
  checkScreen,
  colleague,
  enter,
  finishVisit,
  outlet,
  ownService,
  person,
  publishForm,
  startVisit,
  work,
} from './care-scene.ts';
import { expect, test } from './fixtures.ts';

test.describe.configure({ mode: 'serial' });
let me: Colleague;
test.beforeAll(async () => {
  me = await colleague('Laras Ayuningtyas');
});
test.beforeEach(({ page }) => enter(page, me.api));
// Other files start brow visits too, and must not be asked for the form of TBL-052.

test('TBL-053 a practitioner works through a visit, a reload keeps the time, and the chair waits to be cleaned', async ({ page }) => {
  const v = await bookVisit('cut', me.staffId, 'Sekar Arum');
  await arriveVisit(v);
  await page.goto('/team/my-day');
  await expect(page.getByRole('heading', { name: 'Sekar Arum' })).toBeVisible();
  await checkScreen(page);
  await page.getByRole('link', { name: 'Open and start' }).click();
  await page.getByRole('button', { name: 'Start the treatment' }).click();
  const finish = page.getByRole('button', { name: 'Finish hands-on' });
  await expect(finish).toBeVisible();
  await checkScreen(page);

  const shown = async () => {
    const text = await page.locator('li[aria-current=step]').textContent();
    const [, m, s] = /(\d+):(\d\d)/.exec(text ?? '') ?? [];
    return Number(m) * 60 + Number(s);
  };
  await expect.poll(shown).toBeGreaterThanOrEqual(3);
  await page.reload();
  await expect(finish).toBeVisible();
  expect(await shown()).toBeGreaterThanOrEqual(3);

  await finish.click();
  await page.getByRole('button', { name: 'Finish the visit' }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('will wait to be cleaned');
  await confirm.getByRole('button', { name: 'Finish the visit' }).click();
  await expect(page.getByRole('heading', { name: 'Looking after it at home' })).toBeVisible();
  await expect(page.getByText('Trim every five weeks.')).toBeVisible();
  await checkScreen(page);

  const chair = (await work(me.api, v)).units[0].name as string;
  await page.goto('/team/resets');
  await expect(page.getByRole('button', { name: `${chair} is clean` })).toBeVisible();
  await checkScreen(page);
  await page.getByRole('button', { name: `${chair} is clean` }).click();
  await expect(page.getByRole('button', { name: `${chair} is clean` })).toBeHidden();
});

test('TBL-052 the start waits for a review by the practitioner', async ({ page }) => {
  const service = await ownService(me, 'Scalp care', 20);
  await publishForm('cek-kulit', 'Cek kulit kepala', 'Scalp check', [ask('sore', 'Apakah kulit kepala sedang luka?', 'Is your scalp sore today?', { flag: ['yes'] })], [service]);
  const v = await bookVisit(service, me.staffId, 'Maya Anggraini');
  await arriveVisit(v);
  await page.goto(`/team/care/${v.id}`);
  const start = page.getByRole('button', { name: 'Start the treatment' });
  await expect(start).toBeDisabled();
  await expect(page.getByText('Not filled in')).toBeVisible();

  const desk = await person('desk');
  const own = `${outlet()}/visits/${v.id}/client-care`;
  const [form] = (await desk.get(own)).forms;
  await desk.post(`${own}/forms`, { templateId: form.templateId, answers: { sore: 'yes' } });
  await page.reload();
  await expect(page.getByText('1 answer needs attention')).toBeVisible();
  await expect(start).toBeDisabled();
  await page.getByRole('button', { name: 'Review answers' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('Is your scalp sore today?')).toBeVisible();
  await expect(sheet.getByRole('img', { name: 'Needs attention' })).toBeVisible();
  await checkScreen(page);
  await sheet.getByRole('radio', { name: 'I have reviewed this' }).click();
  await sheet.getByRole('button', { name: 'I have reviewed this' }).click();
  await expect(start).toBeEnabled();
  await start.click();
  await expect(page.getByRole('button', { name: 'Finish hands-on' })).toBeVisible();
  await finishVisit(me.api, v);
});

test('TBL-055 notes are written and corrected by the practitioner, and stay closed for the desk', async ({ page, browser }) => {
  const v = await bookVisit('cut', me.staffId, 'Intan Permata');
  await startVisit(me.api, v);
  await page.goto(`/team/care/${v.id}`);
  await page.getByRole('tab', { name: 'Private notes' }).click();
  await page.getByRole('textbox', { name: 'Formula' }).fill('6.1 dan 7.0, 20 vol');
  await page.getByRole('button', { name: 'Save note' }).click();
  await expect(page.getByText('6.1 dan 7.0, 20 vol')).toBeVisible();
  await checkScreen(page);
  await page.getByRole('button', { name: 'Correct' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('textbox').first().fill('6.1 dan 7.0, 30 vol');
  await sheet.getByLabel('Reason').fill('Salah tulis kekuatan');
  await checkScreen(page);
  await sheet.getByRole('button', { name: 'Save correction' }).click();
  await expect(page.getByText('6.1 dan 7.0, 30 vol')).toBeVisible();
  await page.getByText('Show 1 earlier version').click();
  await expect(page.getByText('6.1 dan 7.0, 20 vol')).toBeVisible();

  const { clientId } = await work(me.api, v);
  const context = await browser.newContext();
  const other = await context.newPage();
  await enter(other, await person('desk'));
  await other.goto(`/team/care/clients/${clientId}`);
  await expect(
    other
      .getByRole('alert')
      .or(other.getByText(/not allowed|do not have|permission|access/i))
      .first(),
  ).toBeVisible();
  await expect(other.getByText('30 vol')).toHaveCount(0);
  await context.close();
  await finishVisit(me.api, v);
});

test('TBL-056 a photo needs permission, loses its hidden data, and is shown only on request', async ({ page }) => {
  const v = await bookVisit('cut', me.staffId, 'Nirmala Dewi');
  await startVisit(me.api, v);
  await page.goto(`/team/care/${v.id}`);
  await page.getByRole('tab', { name: 'Photos' }).click();
  await expect(page.getByText('The client has not been asked about photos')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Take a photo' })).toHaveCount(0);
  const own = `${outlet()}/visits/${v.id}/client-care`;
  const care = await me.api.get(own);
  const consent = care.consents.find((c: { purpose: string }) => c.purpose === 'private_photo');
  await me.api.post(`${own}/consents`, { purpose: 'private_photo', granted: true, document: consent.document });
  await page.reload();
  await page.getByRole('tab', { name: 'Photos' }).click();
  // A real picture, drawn by the browser itself, with a location written into it as a phone would.
  const png = Buffer.from(
    await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = 1200;
      c.height = 1600;
      const x = c.getContext('2d') as CanvasRenderingContext2D;
      x.fillStyle = 'brown';
      x.fillRect(200, 200, 700, 900);
      return c.toDataURL('image/jpeg', 0.9).split(',')[1] ?? '';
    }),
    'base64',
  );
  const exif = Buffer.concat([Buffer.from([0xff, 0xe1, 0, 24]), Buffer.from('Exif\0\0GPS -6.26 106.8', 'latin1').subarray(0, 22), Buffer.alloc(0)]);
  const phone = Buffer.concat([png.subarray(0, 2), exif, png.subarray(2)]);
  expect(phone.includes('Exif')).toBe(true);
  await page.locator('input[type=file]').setInputFiles({ name: 'IMG_1.jpg', mimeType: 'image/jpeg', buffer: phone });
  await page.getByRole('button', { name: 'Show 1 photo' }).click();
  const image = page.getByRole('img', { name: /^Before, / });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await checkScreen(page);
  const src = (await image.getAttribute('src')) ?? '';
  const file = await page.request.get(src);
  expect(file.headers()['cache-control']).toContain('no-store');
  expect((await file.body()).includes('Exif')).toBe(false);
  await me.api.post(`${own}/consents`, { purpose: 'private_photo', granted: false, document: consent.document });
  expect((await page.request.get(src)).status()).toBeGreaterThanOrEqual(400);
  await finishVisit(me.api, v);
});

test('TBL-051 a visit is handed to a colleague, and the first practitioner loses it at once', async ({ page }) => {
  const next = await colleague('Tiara Kusuma');
  const v = await bookVisit('cut', me.staffId, 'Citra Lestari', 60);
  await page.goto(`/team/care/${v.id}`);
  await page.getByRole('button', { name: 'Hand over' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('radio', { name: 'Tiara Kusuma' }).click();
  await sheet.getByLabel('Note for your colleague').fill('Mulai dari bagian belakang');
  await checkScreen(page);
  await sheet.getByRole('button', { name: 'Hand over' }).click();
  await expect(page).toHaveURL(/my-day/);
  await page.goto(`/team/care/${v.id}`);
  await expect(page.getByText('Citra Lestari')).toHaveCount(0);
  await expect(page.getByText('This visit is not on your list')).toBeVisible();
  expect((await work(next.api, v)).client).toBe('Citra Lestari');
});
