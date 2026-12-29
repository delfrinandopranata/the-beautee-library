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
  type Morning,
  morningForAll,
  morningOver,
  outlet,
  ownService,
  person,
  publishForm,
  startVisit,
  work,
} from './care-scene.ts';
import { salon } from './env.ts';
import { expect, test } from './fixtures.ts';

test.describe.configure({ mode: 'serial' });
let at: Morning;
let me: Colleague;
// A visit cannot pass midnight, and it is evening in Jakarta for a good part of the day here.
test.beforeAll(async () => {
  at = await morningForAll('Laras Ayuningtyas');
  me = at.me;
});
test.afterAll(morningOver);
test.beforeEach(({ page }) => enter(page, me.api));

test('TBL-053 a practitioner works through a visit, a reload keeps the time, and the chair waits to be cleaned', async ({ page, browser }) => {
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
  await page.getByLabel('When should the client come back?').selectOption('4 weeks');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.getByLabel('Note for the client').fill('Dry it with a soft towel.');
  await page.getByRole('button', { name: 'Save the note' }).click();
  await expect(page.getByText('Saved. The client can read it now.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save the note' })).toBeDisabled();
  await checkScreen(page);

  // The client reads it with the advice, and looks for the next time where they were.
  const client = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await client.goto(`/visit#${v.token}`);
  await expect(client.getByText('Dry it with a soft towel.')).toBeVisible();
  await client.getByText('Dry it with a soft towel.').scrollIntoViewIfNeeded();
  await checkScreen(client);
  await client.getByRole('link', { name: 'Find a time' }).click();
  await expect(client).toHaveURL(new RegExp(`branch=.*pick=.*${me.staffId}.*date=`));
  await client.context().close();

  const chair = (await work(me.api, v)).units[0].name as string;
  await page.goto('/team/resets');
  await expect(page.getByRole('button', { name: `${chair} is clean` })).toBeVisible();
  await checkScreen(page);
  await page.getByRole('button', { name: `${chair} is clean` }).click();
  await expect(page.getByRole('button', { name: `${chair} is clean` })).toBeHidden();
});

test('TBL-053 a link to someone who cannot be booked online offers anyone who is free', async ({ browser }) => {
  // The outlet of this file is closed to the public, so this looks at the shared one.
  const shared = salon();
  const slug = `nanda-${crypto.randomUUID().slice(0, 8)}`;
  const { id } = await (await person('owner')).post(`/v1/branches/${shared.branch}/team`, { name: 'Nanda Wiratama', slug });
  const context = await browser.newContext();
  const client = await context.newPage();
  await client.goto(`/book?branch=${shared.branch}&pick=${shared.service.cut}.${id}`);
  await expect(client.getByLabel('With whom')).toBeVisible();
  await context.close();
});

test('TBL-051 two clients at once both stand at the top with the time their step still takes', async ({ page }) => {
  await inTheMorning('Laras Pagi', async ({ me }) => {
    await enter(page, me.api);
    await page.setViewportSize({ width: 390, height: 844 });
    // While the colour works by itself, someone else is in the other chair.
    const colour = await bookVisit('colour', me.staffId, 'Kirana Warna');
    const brows = await bookVisit('brows', me.staffId, 'Lestari Alis', 30);
    await startVisit(me.api, colour);
    const [first] = (await work(me.api, colour)).stages;
    await me.api.post(`${outlet()}/care/visits/${colour.id}/stages/${first.id}`, { action: 'finish', version: first.version, startNext: true });
    await startVisit(me.api, brows);
    await page.goto('/team/my-day');
    await expect(page.getByRole('region', { name: 'Kirana Warna' })).toContainText(/: 30 min left\s*You are free during this step/);
    await expect(page.getByRole('region', { name: 'Lestari Alis' })).toContainText(/Hands-on: 20 min left/);
    await expect(page.getByRole('link', { name: 'Continue' })).toHaveCount(2);
    await checkScreen(page);

    // The visit that is going on is no past visit.
    await page.goto(`/team/care/${colour.id}`);
    await page.getByRole('tab', { name: 'Private notes' }).click();
    await expect(page.getByRole('heading', { name: 'Past visits' })).toBeVisible();
    await expect(page.getByText('No finished visits yet.')).toBeVisible();
    for (const v of [brows, colour]) await finishVisit(me.api, v);
  });
});

test('TBL-051 the chosen day is still there after a look at one of its visits', async ({ page }) => {
  const desk = at.desk;
  const start = Math.ceil((Date.now() / 1000 + 86_400) / 900) * 900;
  await desk.post(`${outlet()}/visits`, {
    selections: [{ serviceId: at.service.cut, optionIds: [], staffId: me.staffId }],
    start,
    contact: { name: 'Nadia Nanti', phone: '+62 812 1111 3333', email: '', preference: 'whatsapp' },
    source: 'reception',
    termsExplained: true,
  });
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: at.timeZone }).format(start * 1000);
  await page.goto(`/team/my-day?date=${date}`);
  await page.getByRole('link', { name: /Nadia Nanti/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Nadia Nanti' })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'My day' }).click();
  await expect(page.getByRole('link', { name: /Nadia Nanti/ })).toBeVisible();
  await page.goBack();
  await page.goBack();
  await expect(page.getByRole('link', { name: /Nadia Nanti/ })).toBeVisible();
  await page.getByRole('button', { name: 'Today' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'My day' })).toBeVisible();
  await expect(page).toHaveURL(/my-day$/);
  // A cut or wrong date shows today.
  await page.goto('/team/my-day?date=2026-02-31');
  await expect(page.getByRole('heading', { level: 1, name: 'My day' })).toBeVisible();
});

test('TBL-053 the screen stays on while a step runs, and may go dark once it is paused', async ({ page }) => {
  // The browser's own answer is replaced, because a test has no screen that could go dark.
  await page.addInitScript(() => {
    const lock = { released: true };
    Object.defineProperty(navigator, 'wakeLock', {
      value: {
        request: async () => {
          const mine = { released: false, release: async () => Object.assign(mine, { released: true }) };
          Object.assign(window, { lock: mine });
          return mine;
        },
      },
    });
    Object.assign(window, { lock });
  });
  const on = () => page.evaluate(() => !(window as unknown as { lock: { released: boolean } }).lock.released);
  const v = await bookVisit(await ownService(me, 'Hand massage', 20), me.staffId, 'Ratih Layar');
  await arriveVisit(v);
  await page.goto(`/team/care/${v.id}`);
  await expect(page.getByRole('button', { name: 'Start the treatment' })).toBeVisible();
  expect(await on()).toBe(false);
  await page.getByRole('button', { name: 'Start the treatment' }).click();
  await expect.poll(on).toBe(true);
  // Private notes are not kept in view on a device that someone put down.
  await page.getByRole('tab', { name: 'Private notes' }).click();
  await expect.poll(on).toBe(false);
  await page.getByRole('tab', { name: 'Work' }).click();
  await expect.poll(on).toBe(true);
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect.poll(on).toBe(false);
  await page.getByRole('button', { name: /^Resume/ }).click();
  await expect.poll(on).toBe(true);
  await finishVisit(me.api, v);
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

  const desk = at.desk;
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
  await enter(other, at.desk);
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
  await sheet.getByRole('button', { name: 'Hand over' }).click();
  await expect(sheet.getByRole('radiogroup')).toHaveAccessibleDescription('Choose one.');
  await expect(page).toHaveURL(new RegExp(`/team/care/${v.id}`));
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
