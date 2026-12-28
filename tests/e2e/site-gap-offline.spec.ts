import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import { at, book, phone } from './desk-scene.ts';
import { BASE } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';

const PASSWORD = 'melati di tepi kolam 9';
// New accounts are limited for each network address, so these come from one of their own.
test.use({ extraHTTPHeaders: { 'CF-Connecting-IP': `10.18.0.${1 + Math.floor(Math.random() * 250)}` } });
const NAME = 'Kirana Luring';
test.use({ serviceWorkers: 'allow' });
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.getItem('tbl.locale') ?? localStorage.setItem('tbl.locale', 'en'));
});

/** From here on pages come through the service worker, as in the installed app. */
async function installed(page: Page) {
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}
/** A signed-in client who has opened a confirmed visit on this device. */
async function clientWithVisit(page: Page, day: number) {
  const visit = await book(NAME, at(day, '09:00'), 'manicure', 'sinta');
  await installed(page);
  await page.goto('/account');
  await page.getByRole('tab', { name: 'Create an account' }).click();
  await page.getByLabel('Name', { exact: true }).fill(NAME);
  await page.getByLabel('Email').fill(`luring${Date.now()}${day}@client.test`);
  await page.getByLabel('Phone number').fill(phone());
  await page.getByLabel('New password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create an account' }).click();
  await expect(page.getByRole('heading', { name: NAME })).toBeVisible();
  await page.goto(`/visit#${visit.token}`);
  await expect(page.getByText(`Booking code ${visit.code}`)).toBeVisible();
  await page.getByRole('button', { name: 'Keep in my account' }).click();
  await expect(page.getByRole('button', { name: 'Keep in my account' })).toHaveCount(0);
  return visit;
}
const nav = (page: Page, name: string) => page.getByRole('navigation', { name: 'Menu' }).filter({ visible: true }).getByRole('link', { name });

/** Nothing on the page that a person or a screen reader can reach tells of the visit or the client. */
async function nothingPrivate(page: Page, code: string) {
  await expect(page.getByRole('heading', { level: 1, name: 'This page needs a connection' })).toBeVisible();
  const shown = await page.locator('body').innerText();
  expect(shown).toContain('You are offline');
  for (const secret of [NAME, code, 'Gel manicure', 'Sinta', 'confirmed', 'Confirmed', '09:00', 'Kemang']) expect(shown).not.toContain(secret);
  expect(await page.title()).not.toContain(NAME);
}

test('without a connection a confirmed visit and its client are not shown, after a reload or before one (TBL-018)', async ({ page, context }) => {
  const visit = await clientWithVisit(page, 27);
  await page.goto(`/visits/${visit.id}`);
  await expect(page.getByText(`Booking code ${visit.code}`)).toBeVisible();
  await nav(page, 'Visits').click();
  await expect(page.getByRole('main').getByText('Gel manicure')).toBeVisible();
  await nav(page, 'Account').click();
  await expect(page.getByRole('heading', { name: NAME })).toBeVisible();

  // The page is still open and its answers are still in memory.
  await context.setOffline(true);
  await nothingPrivate(page, visit.code);
  await checkPage(page);
  await nav(page, 'Visits').click();
  await nothingPrivate(page, visit.code);
  await page.goBack();
  await nothingPrivate(page, visit.code);

  // The app is opened again from the home screen.
  for (const path of ['/visit', '/visits', `/visits/${visit.id}`, '/account', '/account/notices']) {
    await page.goto(path);
    await nothingPrivate(page, visit.code);
  }
  await nav(page, 'Services').click();
  await expect(page.getByRole('link', { name: /Haircut/ })).toBeVisible();
  await expect(page.getByText(NAME)).toHaveCount(0);

  // The page continues by itself when the connection is back.
  await nav(page, 'Visits').click();
  await context.setOffline(false);
  await expect(page.getByRole('main').getByText('Gel manicure')).toBeVisible();
});

test('a visit opened with its private link is hidden offline, and what was typed is kept (TBL-018)', async ({ page, context }) => {
  const visit = await book(NAME, at(28, '09:00'), 'manicure', 'sinta');
  await installed(page);
  await page.goto('/account');
  await page.getByLabel('Email').fill('setengah@client.test');
  await context.setOffline(true);
  await expect(page.getByRole('heading', { level: 1, name: 'This page needs a connection' })).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByLabel('Email')).toHaveValue('setengah@client.test');
  await expect(page.getByLabel('Email')).toBeFocused();

  await page.goto(`/visit#${visit.token}`);
  await expect(page.getByText(`Booking code ${visit.code}`)).toBeVisible();
  // The window for a new time names the current one, so it goes away as well.
  await page.getByRole('button', { name: 'Change the time' }).click();
  await expect(page.getByRole('dialog', { name: 'Change the time' })).toContainText('09:00');
  await context.setOffline(true);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await nothingPrivate(page, visit.code);
  await page.reload();
  await nothingPrivate(page, visit.code);
});

/** The same site, except that its service worker can be replaced by a newer one, as a release does. */
async function release(): Promise<{ url: string; publish(): void; server: Server }> {
  let extra = '';
  const server = createServer(async (req, res) => {
    const from = await fetch(`${BASE}${req.url}`, { headers: { Cookie: req.headers.cookie ?? '' } });
    let body = Buffer.from(await from.arrayBuffer());
    if (req.url === '/sw.js') body = Buffer.from(body.toString().replace(/const VERSION = '(.*?)'/, `const VERSION = '$1${extra}'`));
    res.writeHead(from.status, { 'Content-Type': from.headers.get('content-type') ?? 'text/plain', 'Cache-Control': 'no-cache' }).end(body);
  });
  const publish = () => {
    extra = '-next';
  };
  await new Promise<void>((go) => server.listen(0, 'localhost', go));
  return { url: `http://localhost:${(server.address() as AddressInfo).port}`, publish, server };
}

test('a new version waits for the person, keeps the page until then, and loads when asked (TBL-018)', async ({ page }) => {
  const site = await release();
  try {
    const shells = () => page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('shell-')));
    let loads = 0;
    page.on('load', () => void loads++);
    await page.goto(site.url);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    const [first] = await shells();
    // The very first installation is not an update.
    await expect(page.getByText('A new version is ready.')).toHaveCount(0);

    site.publish();
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update());
    const notice = page.getByRole('status').filter({ hasText: 'A new version is ready.' });
    await expect(notice).toBeVisible();
    await checkPage(page);
    // Nothing changes under the person's hands.
    expect(loads).toBe(1);
    expect(await shells()).toEqual([first, `${first}-next`]);

    await notice.getByRole('button', { name: 'Load it now' }).press('Enter');
    await expect.poll(() => loads).toBe(2);
    await expect(page.getByRole('link', { name: /Haircut/ })).toBeVisible();
    await expect(notice).toHaveCount(0);
    expect(await shells()).toEqual([`${first}-next`]);
  } finally {
    site.server.closeAllConnections();
    site.server.close();
  }
});

test('the service worker shows an empty message from the server as an alert in the chosen words (TBL-019)', async ({ page, context }) => {
  await installed(page);
  await page.evaluate(async () => {
    await (await caches.open('alerts-1')).put('/alert.json', Response.json({ title: 'The Beautee Library', body: 'There is something new for you.', path: '/account/notices' }));
  });
  // The headless browser draws no alerts, so the worker keeps what it would show.
  const [worker] = context.serviceWorkers();
  await worker?.evaluate(() => {
    const scope = globalThis as unknown as { shown: object[]; registration: { showNotification: unknown } };
    scope.shown = [];
    scope.registration.showNotification = async (title: string, { body, data, tag }: { body: string; data: string; tag: string }) =>
      void scope.shown.push({ title, body, data, tag });
  });
  const cdp = await context.newCDPSession(page);
  const registration = new Promise<string>((found) =>
    cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => registrations[0] && found(registrations[0].registrationId)),
  );
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(page.url()).origin, registrationId: await registration, data: '' });
  const shown = () => worker?.evaluate(() => (globalThis as unknown as { shown: object[] }).shown);
  await expect.poll(shown).toEqual([{ title: 'The Beautee Library', body: 'There is something new for you.', data: '/account/notices', tag: 'notice' }]);
});
