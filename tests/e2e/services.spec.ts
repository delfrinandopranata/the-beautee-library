import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { addDays, toLocal } from '../../packages/domain/src/index.ts';
import { as, PORT, STATE, salon } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { code, newSecret, PASSWORD, proof, Visitor } from './salon.ts';

const root = fileURLToPath(new URL('../..', import.meta.url));
const phone = { viewport: { width: 390, height: 844 } };
const today = () => toLocal(Math.floor(Date.now() / 1000), 'Asia/Jakarta').date;
const section = (page: Page, name: string) => page.locator('section').filter({ has: page.getByRole('heading', { name, exact: true }) });

/** An installation of its own: the owner has set up the salon and nothing else exists. */
async function newSalon(port: number) {
  const child = spawn('node', ['scripts/dev.mjs', '--port', String(port), '--state', `${STATE}/empty`, '--fresh'], { cwd: root, stdio: 'ignore', detached: true });
  const stop = () => {
    if (child.pid) process.kill(-child.pid, 'SIGTERM');
  };
  const base = `http://localhost:${port}`;
  try {
    await expect
      .poll(
        () =>
          fetch(`${base}/v1/health`).then(
            (r) => r.ok,
            () => false,
          ),
        { timeout: 90_000 },
      )
      .toBe(true);
    const owner = await new Visitor(base).open();
    const secret = newSecret();
    const handle = 'owner@example.test';
    await owner.post('/v1/setup', {
      setupToken: process.env.SETUP_TOKEN ?? /SETUP_TOKEN=(\S+)/.exec(readFileSync(resolve(root, 'apps/api/.dev.vars'), 'utf8'))?.[1],
      salon: 'Salon Baru',
      name: 'Ayu Lestari',
      handle,
      proof: await proof(owner, handle, PASSWORD),
      totpSecret: secret,
      totpCode: code(secret),
      locale: 'en',
      branch: { name: 'Kemang', slug: 'kemang', timeZone: 'Asia/Jakarta' },
    });
    await owner.open();
    return { base, owner, stop };
  } catch (e) {
    stop();
    throw e;
  }
}

test('TBL-022 a new salon without categories adds its first service on a phone and clients see it', async ({ browser }) => {
  test.setTimeout(180_000);
  const { base, owner, stop } = await newSalon(Number(PORT) + 1);
  try {
    const context = await browser.newContext({ ...phone, baseURL: base, storageState: owner.storage(), hasTouch: true, serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.goto('/team/services');
    await expect(page.getByText('Your menu is empty')).toBeVisible();
    await checkPage(page);
    await page.getByRole('link', { name: 'Add your first service' }).click();
    await page.getByRole('button', { name: 'Check and publish' }).click();
    // What is missing is said next to each field, and the first one gets the focus.
    await expect(page.getByText('Name the category.')).toBeVisible();
    await expect(page.getByText('Enter a price.')).toBeVisible();
    await expect(page.getByLabel('Category, Indonesian')).toBeFocused();
    await checkPage(page);
    await page.getByLabel('Category, Indonesian').fill('Kuku');
    await page.getByLabel('Name of the service, Indonesian').fill('Manikur sederhana');
    await expect(page.getByText('Empty, so clients read the Indonesian text.').first()).toBeVisible();
    await page.getByLabel('Price', { exact: true }).fill('95000');
    await page.getByLabel('How long it takes').fill('40');
    await page.getByRole('button', { name: 'Check and publish' }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByText('Manikur sederhana')).toBeVisible();
    await expect(sheet.getByText('Rp95.000')).toBeVisible();
    await checkPage(page);
    await sheet.getByRole('button', { name: 'Publish now' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Manikur sederhana' })).toBeVisible();
    await expect(page.getByText('On the menu')).toBeVisible();
    // The page says honestly what is still missing before anyone can book.
    const missing = page.getByText('Nobody can book this yet');
    await expect(missing).toBeVisible();
    await expect(page.getByText('Not registered at this outlet: Chair.')).toBeVisible();
    await checkPage(page);

    // The other steps of opening have their own tests. Here they are filled in so that the outlet can open.
    const b = (await owner.get('/v1/session')).branches[0].id;
    await owner.put(`/v1/branches/${b}/hours`, { hours: [{ weekday: 1, opens: 540, closes: 1080 }] });
    await owner.post(`/v1/branches/${b}/policies`, {
      rules: { freeCancelMinutes: 1440, lateCancelFeeBps: 5000, noShowFeeBps: 10_000, graceMinutes: 15, depositBps: 0, depositThreshold: 0 },
      termsId: 'Batal gratis sampai 24 jam sebelumnya.',
      termsEn: 'Cancel free until 24 hours before.',
    });
    const { settings } = await owner.get(`/v1/branches/${b}/settings`);
    await owner.put(`/v1/branches/${b}/settings`, { ...settings, address: 'Jalan Contoh 1', phone: '+6281200000000', whatsapp: '+6281200000000' });
    await page.getByRole('link', { name: 'See what is missing' }).click();
    await page.reload();
    await page.getByRole('button', { name: 'Open outlet' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Open outlet' }).click();
    await expect(page.getByText('Clients can see this outlet')).toBeVisible();

    const visitor = await (await browser.newContext({ ...phone, baseURL: base, locale: 'id-ID', serviceWorkers: 'block' })).newPage();
    await visitor.goto('/');
    await expect(visitor.getByRole('heading', { name: 'Kuku' })).toBeVisible();
    await visitor
      .getByRole('link', { name: /Manikur sederhana/ })
      .first()
      .click();
    await expect(visitor.getByRole('heading', { level: 1, name: 'Manikur sederhana' })).toBeVisible();
    await expect(visitor.getByText('Rp95.000').first()).toBeVisible();

    // TBL-005: before the first booking the owner can still choose ringgit. The price keeps its number.
    await page.goto('/team/outlet?tab=details');
    await page.getByLabel('Currency').selectOption('MYR');
    await expect(page.getByText('50 becomes RM50.00')).toBeVisible();
    await checkPage(page);
    await page.getByRole('button', { name: 'Save currency' }).click();
    await expect(page.getByRole('button', { name: 'Save currency' })).toBeDisabled();
    await page.goto('/team/services');
    await expect(page.getByText('RM95,000.00')).toBeVisible();
    await page.getByRole('link', { name: /Manikur sederhana/ }).click();
    const price = page.getByLabel('Price', { exact: true });
    await price.fill('');
    await price.pressSequentially('1180.505');
    await expect(price).toHaveValue('1180.50');
    await price.blur();
    await expect(price).toHaveValue('1,180.50');
    await price.fill('118.5');
    await page.getByRole('button', { name: 'Check and publish' }).click();
    await expect(page.getByRole('dialog').getByText('RM118.50').first()).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'Publish now' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const guest = await (await browser.newContext({ ...phone, baseURL: base, locale: 'en-GB', serviceWorkers: 'block' })).newPage();
    await guest.goto('/services/manikur-sederhana');
    await expect(guest.getByText('RM118.50').first()).toBeVisible();
    await checkPage(guest);
  } finally {
    stop();
  }
});

test.describe('the owner', () => {
  test.use(as('owner'));

  /** A service of its own for each test, made through the same API as the screen. */
  async function service(page: Page, name: string, price: number) {
    const v = new Visitor(salon().base);
    for (const c of await page.context().cookies()) v.cookies.set(c.name, c.value);
    await v.open();
    const { categories } = await v.get('/v1/catalog/manage');
    const slug = name.toLowerCase().replaceAll(' ', '-');
    const { id } = await v.post('/v1/services', {
      slug,
      categoryId: categories[0].id,
      branchIds: [salon().branch],
      publishAt: 0,
      content: {
        nameId: name,
        nameEn: name,
        priceType: 'fixed',
        priceMin: price,
        priceMax: price,
        stages: [{ kind: 'hands_on', nameId: 'Pengerjaan', nameEn: 'Hands-on work', minutes: 30, needs: [{ kind: 'person' }, { kind: 'chair' }] }],
      },
    });
    return { id, slug, api: v };
  }

  test('TBL-022 TBL-023 steps, choices and extras that cannot go together', async ({ page }) => {
    await page.goto('/team/services/new');
    await page.getByLabel('Name of the service, Indonesian').fill('Pewarnaan akar');
    await page.getByLabel('Name of the service, English').fill('Root colour');
    await page.getByText('Price range').click();
    await page.getByLabel('Lowest price').fill('400000');
    await page.getByLabel('Highest price').fill('300000');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('This must be more than the lowest price.')).toBeVisible();
    await page.getByLabel('Highest price').fill('600000');

    await page.getByText('Several steps').click();
    await page.getByRole('button', { name: 'Add step' }).click();
    const steps = page.locator('#service ol > li');
    await expect(steps).toHaveCount(3);
    // The new step comes before cleaning and becomes waiting time without the practitioner.
    await steps.nth(1).getByLabel('Kind of step').selectOption('processing');
    await steps.nth(1).getByRole('checkbox', { name: 'Practitioner' }).click();
    await expect(steps.nth(1).getByText('The practitioner is free during this step.')).toBeVisible();
    await expect(page.getByText('The practitioner is free from minute 60 to minute 75 and can help someone else.')).toBeVisible();
    await steps.nth(0).getByRole('checkbox', { name: 'Practitioner' }).click();
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.locator('#service [data-problem]')).toBeVisible();
    await steps.nth(0).getByRole('checkbox', { name: 'Practitioner' }).click();

    const option = async (open: string, name: string, more: string, minutes?: string) => {
      await page.getByRole('button', { name: open }).click();
      const sheet = page.getByRole('dialog');
      await sheet.getByLabel('Name, Indonesian').fill(name);
      if (more) {
        await sheet.getByText('Costs more').click();
        await sheet.getByLabel('Added to the price').fill(more);
      }
      if (minutes) await sheet.getByLabel('Extra time').fill(minutes);
      return sheet;
    };
    let sheet = await option('Add a choose-one list', 'Rambut pendek', '');
    await sheet.getByRole('button', { name: 'Use this' }).click();
    sheet = await option('Add a choice', 'Rambut panjang', '100000', '20');
    await checkPage(page);
    await sheet.getByRole('button', { name: 'Use this' }).click();
    sheet = await option('Add an extra', 'Lepas warna lama', '50000');
    await sheet.getByRole('checkbox', { name: 'Rambut panjang' }).click();
    await sheet.getByRole('button', { name: 'Use this' }).click();
    await expect(page.getByText('Not with Lepas warna lama')).toBeVisible();
    await expect(page.getByText('Not with Rambut panjang')).toBeVisible();
    await expect(page.getByRole('switch', { name: 'Clients must choose' })).toBeChecked();
    await checkPage(page);

    await page.getByRole('button', { name: 'Check and publish' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Publish now' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Root colour' })).toBeVisible();
    // Everything comes back from the server as it was entered.
    await expect(page.getByText('+Rp100.000, +20 min').first()).toBeVisible();
    await expect(page.getByText('Not with Rambut panjang')).toBeVisible();

    const v = await new Visitor(salon().base).open();
    const listed = (await v.get(`/v1/catalog?branch=kemang`)).services.find((s: { name: { en: string } }) => s.name.en === 'Root colour');
    expect([listed.priceMin, listed.priceMax, listed.minutes]).toEqual([400_000, 600_000, 75]);
  });

  test('TBL-027 a new price from a later date shows its difference and can be cancelled', async ({ page }) => {
    const s = await service(page, 'Creambath uji', 150_000);
    await page.goto(`/team/services/${s.id}`);
    await page.getByLabel('Price', { exact: true }).fill('175000');
    await page.getByRole('button', { name: 'Check and publish' }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByText('The price changes from Rp150.000 to Rp175.000.')).toBeVisible();
    await sheet.getByText('On a date').click();
    await sheet.getByLabel('Starts on').fill(addDays(today(), 10));
    await checkPage(page);
    await sheet.getByRole('button', { name: /^Publish from / }).click();
    await expect(page.getByText(/^Another version is planned from /)).toBeVisible();
    await expect(section(page, 'What applies when').getByRole('listitem')).toHaveCount(2);
    await expect(page.getByLabel('Price', { exact: true })).toHaveValue('150.000');
    const price = async () => (await s.api.get(`/v1/catalog?branch=kemang&n=${Math.random()}`)).services.find((x: { id: string }) => x.id === s.id).priceMin;
    expect(await price()).toBe(150_000);
    await checkPage(page);

    await page.getByRole('button', { name: 'Cancel this change' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel this change' }).click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(section(page, 'What applies when').getByText(/Rp175\.000/)).toHaveCount(0);
  });

  test('TBL-022 a draft stays hidden, and unsaved changes are not lost silently', async ({ page }) => {
    const s = await service(page, 'Totok uji', 90_000);
    await page.goto(`/team/services/${s.id}`);
    await page.getByLabel('Name of the service, English').fill('Face massage');
    await page.getByRole('link', { name: 'Services and prices' }).first().click();
    const ask = page.getByRole('alertdialog', { name: 'Leave without saving?' });
    await expect(ask).toBeVisible();
    await checkPage(page);
    await ask.getByRole('button', { name: 'Back' }).click();
    await expect(page.getByLabel('Name of the service, English')).toHaveValue('Face massage');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('This is your draft. Clients still see the version before it.')).toBeVisible();
    const seen = (await s.api.get(`/v1/catalog?branch=kemang&n=2`)).services.find((x: { id: string }) => x.id === s.id);
    expect(seen.name.en).toBe('Totok uji');
    await page.getByRole('button', { name: 'Discard draft' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Discard draft' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Totok uji' })).toBeVisible();
    // Someone else saves first: nothing is overwritten, and the page says so.
    await page.getByLabel('Price', { exact: true }).fill('95000');
    const now = (await s.api.get('/v1/catalog/manage')).services.find((x: { id: string }) => x.id === s.id);
    await s.api.call('PATCH', `/v1/services/${s.id}`, { branchIds: [salon().branch, salon().second], version: now.version });
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('Someone else just changed this service')).toBeVisible();
    await expect(page.getByLabel('Price', { exact: true })).toHaveValue('95.000');
    await checkPage(page);
    await page.getByRole('button', { name: 'Load the latest version' }).click();
    await expect(page.getByLabel('Price', { exact: true })).toHaveValue('90.000');
  });

  test('TBL-022 a service is retired and brought back', async ({ page }) => {
    const s = await service(page, 'Masker uji', 80_000);
    await page.goto(`/team/services/${s.id}`);
    await page.getByRole('button', { name: 'Stop selling' }).click();
    const ask = page.getByRole('alertdialog', { name: 'Stop selling Masker uji?' });
    await checkPage(page);
    await ask.getByRole('button', { name: 'Stop selling' }).click();
    await expect(page.getByText('This service is no longer sold.', { exact: false })).toBeVisible();
    await checkPage(page);
    await page.goto('/team/services');
    await page.getByLabel('Search services').fill('masker');
    await expect(page.getByText('Nothing matches')).toBeVisible();
    await page.getByLabel('Show').selectOption('No longer sold');
    await checkPage(page);
    await page.getByRole('link', { name: /Masker uji/ }).click();
    await page.getByRole('button', { name: 'Bring back' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Bring back' }).click();
    await expect(page.getByText('On the menu')).toBeVisible();
  });

  test('TBL-022 prices go up together, with the new price shown first', async ({ page }) => {
    const s = await service(page, 'Harga naik', 80_000);
    await page.goto('/team/services');
    await page.getByRole('button', { name: 'Change prices' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByRole('button', { name: 'Change prices' }).click();
    await expect(sheet.getByText('Enter a number from 1 to 90.')).toBeVisible();
    await expect(sheet.getByLabel('How much')).toBeFocused();
    await sheet.getByLabel('How much').fill('12');
    // Other tests sell the rest of the menu at its price.
    for (const all of await sheet.getByRole('checkbox', { name: /^Everything in/ }).all()) if (await all.isChecked()) await all.click();
    await sheet.getByRole('button', { name: 'Change prices' }).click();
    await expect(sheet.getByText('Choose services whose price changes.')).toBeInViewport();
    await sheet.getByRole('checkbox', { name: 'Harga naik' }).click();
    await expect(sheet.getByText('Rp80.000 becomes Rp90.000')).toBeVisible();
    await sheet.getByLabel('Round to the nearest').selectOption('Rp5.000');
    await checkPage(page);
    await sheet.getByRole('button', { name: 'Change 1 price' }).click();
    await expect(page.getByText('1 price changed')).toBeVisible();
    await expect(page.getByRole('link', { name: /Harga naik/ })).toContainText('Rp90.000');
    await page.goto(`/team/services/${s.id}`);
    await page.getByRole('button', { name: 'Stop selling' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Stop selling' }).click();
    await expect(page.getByText('This service is no longer sold.', { exact: false })).toBeVisible();
  });

  test('TBL-022 the price list prints the menu in two languages, also with prices that are only planned', async ({ page }) => {
    const s = await service(page, 'Harga kertas', 70_000);
    const later = addDays(today(), 40);
    const { services } = await s.api.get('/v1/catalog/manage');
    const now = services.find((x: { id: string }) => x.id === s.id);
    await s.api.post(`/v1/services/${s.id}/versions`, {
      version: now.version,
      publishAt: Date.parse(`${later}T00:00:00+07:00`) / 1000,
      content: {
        nameId: 'Harga kertas',
        nameEn: 'Paper price',
        priceType: 'fixed',
        priceMin: 75_000,
        priceMax: 75_000,
        stages: [{ kind: 'hands_on', nameId: 'Pengerjaan', nameEn: 'Hands-on work', minutes: 45, needs: [{ kind: 'person' }, { kind: 'chair' }] }],
        options: [{ key: 'a', nameId: 'Rambut panjang', nameEn: 'Long hair', priceDelta: 20_000, minutesDelta: 0, stageKind: 'hands_on' }],
      },
    });
    await page.goto('/team/services');
    await page.getByRole('link', { name: 'Price list' }).click();
    const paper = page.getByRole('article', { name: 'Price list' });
    const line = paper.getByRole('listitem').filter({ hasText: 'Harga kertas' });
    await expect(line).toContainText('Rp70.000');
    await expect(line).toContainText('30');
    await checkPage(page);
    await page.getByLabel('Prices on').fill(later);
    await expect(line.first()).toContainText('Rp75.000');
    await expect(line.first()).toContainText('/ Paper price');
    await expect(line.first()).toContainText('+Rp20.000');
    await page.getByLabel('Show choices and what they add').click();
    await expect(paper.getByText('+Rp20.000')).toHaveCount(0);
    await page.getByLabel('Language on paper').selectOption('English');
    await expect(paper.getByText('Paper price')).toBeVisible();
    await expect(paper.getByText('Harga kertas')).toHaveCount(0);
    await page.emulateMedia({ media: 'print' });
    await expect(page.getByRole('button', { name: 'Print the price list' })).toBeHidden();
    await expect(paper.getByText('Paper price')).toBeVisible();
    await page.emulateMedia({ media: null });
    // A narrow phone with the longest names.
    await page.setViewportSize({ width: 320, height: 640 });
    await page.getByLabel('Language on paper').selectOption('Indonesian and English');
    await checkPage(page);
    await page.goto(`/team/services/${s.id}`);
    await page.getByRole('button', { name: 'Stop selling' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Stop selling' }).click();
    await expect(page.getByText('This service is no longer sold.', { exact: false })).toBeVisible();
  });

  test('TBL-022 categories are added, renamed and put in order', async ({ page }) => {
    await page.goto('/team/services');
    await page.getByRole('button', { name: 'Categories' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByRole('button', { name: 'Add category' }).click();
    await sheet.getByLabel('Name, Indonesian').fill('Pijat');
    await sheet.getByRole('button', { name: 'Add category' }).click();
    await sheet.getByRole('button', { name: 'Rename: Pijat' }).click();
    await sheet.getByLabel('Name, English').fill('Massage');
    await sheet.getByRole('button', { name: 'Rename' }).click();
    await expect(sheet.getByRole('listitem').last()).toContainText('Massage');
    await checkPage(page);
    await sheet.getByRole('button', { name: 'Move Massage up' }).click();
    await expect(sheet.getByRole('listitem').last()).not.toContainText('Massage');
    await page.reload();
    await page.getByRole('button', { name: 'Categories' }).click();
    await expect(page.getByRole('dialog').getByRole('listitem').last()).not.toContainText('Massage');
  });
});

test('TBL-024 a practitioner offers a picture, a manager publishes it and takes it down again', async ({ browser }) => {
  const own = await (await browser.newContext(as('practitioner'))).newPage();
  await own.goto('/team/profile');
  await own.getByRole('button', { name: 'Add picture' }).click();
  const sheet = own.getByRole('dialog');
  // A picture drawn in the browser, so no photo of anyone is needed.
  const png = await own.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 900;
    c.height = 1200;
    const g = c.getContext('2d');
    if (g) {
      g.fillStyle = '#8b5a6b';
      g.fillRect(0, 0, 900, 1200);
    }
    return c.toDataURL('image/png').split(',')[1] ?? '';
  });
  await sheet.getByLabel('Choose a picture').setInputFiles({ name: 'contoh.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await expect(sheet.getByRole('img', { name: 'The chosen picture' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Send for approval' }).click();
  await expect(sheet.getByRole('checkbox')).toBeFocused();
  await expect(sheet.getByText('Tick this to continue.')).toBeVisible();
  await sheet.getByRole('checkbox').click();
  await sheet.getByLabel('What it shows, in Indonesian').fill('Warna rambut cokelat plum');
  await sheet.getByLabel('What it shows, in English').fill('Plum brown hair colour');
  await checkPage(own);
  await sheet.getByRole('button', { name: 'Send for approval' }).click();
  await expect(own.getByText('Waiting for approval')).toBeVisible();
  await expect(own.getByRole('button', { name: /^Publish: / })).toHaveCount(0);
  await checkPage(own);

  const boss = await (await browser.newContext(as('manager'))).newPage();
  await boss.goto(`/team/people/${salon().staff.rani}`);
  await boss.getByRole('button', { name: 'Publish: Plum brown hair colour' }).click();
  await checkPage(boss);
  await boss.getByRole('alertdialog').getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(boss.getByRole('button', { name: 'Take down: Plum brown hair colour' })).toBeVisible();
  await checkPage(boss);

  const visitor = await (await browser.newContext({ locale: 'en-GB' })).newPage();
  await visitor.goto('/people/rani');
  const picture = visitor.getByRole('img', { name: 'Plum brown hair colour' });
  await expect(picture).toBeVisible();
  const src = (await picture.getAttribute('src')) ?? '';
  expect((await visitor.request.get(src)).status()).toBe(200);

  await boss.getByRole('button', { name: 'Take down: Plum brown hair colour' }).click();
  await boss.getByRole('alertdialog').getByRole('button', { name: 'Take down' }).click();
  await expect(boss.getByText('No pictures yet')).toBeVisible();
  expect((await visitor.request.get(src)).status()).toBe(404);
  // An open page of the team would lock the sign-in it shares with other tests after five minutes.
  await Promise.all([own, boss, visitor].map((p) => p.context().close()));
});

test('TBL-024 without protected storage the screen says so and offers nothing that cannot work', async ({ browser }) => {
  const page = await (await browser.newContext(as('practitioner'))).newPage();
  // Production has no storage for photos yet. Only that part of the real answer is changed here.
  await page.route('**/portfolio', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), storage: false, photos: [] } });
  });
  await page.goto('/team/profile');
  await expect(page.getByText('Protected photo storage is not set up')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add picture' })).toHaveCount(0);
  await checkPage(page);
  await page.context().close();
});
