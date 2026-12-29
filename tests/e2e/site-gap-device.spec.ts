import type { Page } from '@playwright/test';
import { colleague, enter } from './care-scene.ts';
import { at, book, day, phone } from './desk-scene.ts';
import { as } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';

const PASSWORD = 'melati di tepi kolam 9';
// New accounts are limited for each network address, so these come from one of their own.
test.use({ extraHTTPHeaders: { 'CF-Connecting-IP': `10.19.0.${1 + Math.floor(Math.random() * 250)}` } });
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.getItem('tbl.locale') ?? localStorage.setItem('tbl.locale', 'en'));
});

/** What a browser answers when the person or a policy says no. */
const denyClipboard = (page: Page) =>
  page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')) } });
  });
/** Keeps what was copied where the test can read it. */
const keepClipboard = (page: Page) =>
  page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => void Object.assign(window, { copied: text }) } });
  });
const copied = (page: Page) => page.evaluate(() => (window as unknown as { copied?: string }).copied ?? '');

test('a calendar file goes to the device, and the details can be copied when nothing opens (TBL-019)', async ({ page }) => {
  await keepClipboard(page);
  const visit = await book('Dewi Kalender', at(29, '09:00'), 'cut', 'rani');
  await page.goto(`/visit#${visit.token}`);
  const file = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Add to calendar' }).click();
  expect((await file).suggestedFilename()).toBe(`${visit.code}.ics`);
  await expect(page.getByRole('status').filter({ hasText: 'The calendar file was sent to this device' })).toBeVisible();
  await checkPage(page);
  await page.getByRole('button', { name: 'Copy the details' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await copied(page)).toMatch(new RegExp(`^The Beautee Library Kemang\\n.*09:00–.* WIB\\n[^]*Booking code ${visit.code}$`));
});

test('without calendar files and without a clipboard the visit is written out to copy by hand (TBL-019)', async ({ page }) => {
  await denyClipboard(page);
  await page.addInitScript(() => {
    URL.createObjectURL = () => {
      throw new DOMException('Denied', 'SecurityError');
    };
  });
  const visit = await book('Dewi Tanpa Kalender', at(29, '12:00'), 'cut', 'rani');
  await page.goto(`/visit#${visit.token}`);
  await page.getByRole('button', { name: 'Add to calendar' }).click();
  const note = page.getByRole('status').filter({ hasText: 'This browser cannot open a calendar file' });
  await expect(note).toContainText('12:00');
  await expect(note).toContainText(`Booking code ${visit.code}`);
  await checkPage(page);
  await note.getByRole('button', { name: 'Copy the details' }).click();
  await expect(note.getByRole('button', { name: 'Copied' })).toHaveCount(0);

  // The link that replaces the old one after a move is shown in full as well.
  await page.getByRole('button', { name: 'Change the time' }).click();
  const dialog = page.getByRole('dialog', { name: 'Change the time' });
  await dialog.getByLabel('Date').fill(day(30));
  await dialog.getByText('Afternoon', { exact: true }).click();
  await dialog.getByText('13:00', { exact: true }).click();
  await dialog.getByRole('button', { name: /^Move to/ }).click();
  await page.getByRole('button', { name: 'Copy the new link' }).click();
  await expect(page.getByText(/\/visit#[\w-]{43}$/)).toBeVisible();
  await checkPage(page);
});

test.describe('alerts', () => {
  /** A signed-in client on the messages page. */
  async function inbox(page: Page) {
    await page.goto('/account?next=/account/notices');
    await page.getByRole('tab', { name: 'Create an account' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Laras Kabar');
    await page.getByLabel('Email').fill(`kabar${Date.now()}@client.test`);
    await page.getByLabel('Phone number').fill(phone());
    await page.getByLabel('New password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create an account' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Messages' })).toBeVisible();
  }
  /** A browser that answers the question in a set way, and keeps the alerts it would show. */
  const browserThat = (page: Page, answer: 'granted' | 'denied', installed = false) =>
    page.addInitScript(
      ([answer, installed]) => {
        const shown: { title: string; body: string }[] = [];
        const showNotification = async (title: string, options: { body: string }) => void shown.push({ title, body: options.body });
        if (installed) navigator.serviceWorker.getRegistration = async () => ({ active: {}, showNotification }) as unknown as ServiceWorkerRegistration;
        let asked = 0;
        class Fake {
          static get permission() {
            return asked ? answer : 'default';
          }
          static async requestPermission() {
            asked++;
            return answer;
          }
          onclick = null;
          constructor(title: string, options: { body: string }) {
            // Phones refuse this and only take alerts from the service worker.
            if (installed) throw new TypeError('Illegal constructor');
            shown.push({ title, body: options.body });
          }
          close() {}
        }
        Object.assign(window, { Notification: Fake, shown, askedTimes: () => asked });
      },
      [answer, installed] as const,
    );

  test('the browser is asked only on request, and after a no the messages stay in the app (TBL-019)', async ({ page }) => {
    await browserThat(page, 'denied');
    await inbox(page);
    expect(await page.evaluate(() => (window as unknown as { askedTimes(): number }).askedTimes())).toBe(0);
    await checkPage(page);
    await page.getByRole('button', { name: 'Turn on alerts' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'This browser blocks alerts. All your news stays here.' })).toBeFocused();
    await expect(page.getByRole('button', { name: /alerts/ })).toHaveCount(0);
    await expect(page.getByText('No messages yet')).toBeVisible();
    await checkPage(page);
  });

  test('a browser without alerts says so and keeps the messages (TBL-019)', async ({ page }) => {
    await page.addInitScript(() => Reflect.deleteProperty(window, 'Notification'));
    await inbox(page);
    await expect(page.getByText('This browser cannot show alerts. All your news stays here.')).toBeVisible();
    await expect(page.getByRole('button', { name: /alerts/ })).toHaveCount(0);
    await expect(page.getByText('No messages yet')).toBeVisible();
  });

  /** The push service of the browser, which tests cannot reach. It keeps the address between pages, as a browser does. */
  const withPush = (page: Page, address: string) =>
    page.addInitScript((address) => {
      // The permission lasts as long as the address does.
      if (localStorage.getItem('test.push')) Object.defineProperty(Notification, 'permission', { value: 'granted' });
      const kept = () => JSON.parse(localStorage.getItem('test.push') ?? 'null') as { endpoint: string; key: number[] } | null;
      const device = () => {
        const d = kept();
        return d && { endpoint: d.endpoint, options: { applicationServerKey: new Uint8Array(d.key).buffer }, unsubscribe: async () => localStorage.removeItem('test.push') };
      };
      const pushManager = {
        getSubscription: async () => device(),
        subscribe: async (o: { applicationServerKey: Uint8Array }) => {
          localStorage.setItem('test.push', JSON.stringify({ endpoint: address, key: [...o.applicationServerKey] }));
          return device();
        },
      };
      navigator.serviceWorker.getRegistration = async () => ({ active: {}, showNotification: async () => undefined, pushManager }) as unknown as ServiceWorkerRegistration;
    }, address);

  test('after a yes the server knows the device, also on the next visit, and forgets it after a no (TBL-019)', async ({ page }) => {
    await browserThat(page, 'granted');
    await withPush(page, `https://updates.push.services.mozilla.com/wpush/v2/${Date.now()}`);
    const sent: string[] = [];
    page.on('request', (r) => {
      if (/\/v1\/me\/alerts/.test(r.url())) sent.push(`${r.method()} ${new URL(r.url()).pathname}`);
    });
    await inbox(page);
    expect(sent).toEqual([]);
    await page.getByRole('button', { name: 'Turn on alerts' }).click();
    await expect(page.getByText('also when the app is closed')).toBeVisible();
    expect(sent).toEqual(['GET /v1/me/alerts', 'PUT /v1/me/alerts']);
    await checkPage(page);
    // The words of an alert wait in the language of the page.
    expect(await page.evaluate(async () => (await (await caches.open('alerts-1')).match('/alert.json'))?.json())).toEqual({
      title: 'The Beautee Library',
      body: 'There is something new for you.',
      path: '/account/notices',
    });
    sent.length = 0;
    await page.reload();
    await expect(page.getByText('also when the app is closed')).toBeVisible();
    expect(sent).toEqual(['GET /v1/me/alerts']);
    await page.getByRole('button', { name: 'Turn off alerts' }).click();
    await expect(page.getByRole('button', { name: 'Turn on alerts' })).toBeVisible();
    await expect.poll(() => sent.at(-1)).toBe('POST /v1/me/alerts/off');
    expect(await page.evaluate(() => localStorage.getItem('test.push'))).toBeNull();
  });

  test('an iPhone in the browser says that alerts need the app on the Home Screen (TBL-019)', async ({ page }) => {
    await page.addInitScript(() => {
      Reflect.deleteProperty(window, 'Notification');
      Object.defineProperty(navigator, 'userAgent', {
        value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 Version/18.5 Mobile/15E148 Safari/604.1',
      });
    });
    await inbox(page);
    await expect(page.getByText('On an iPhone or iPad, alerts only work from the app on the Home Screen.')).toBeVisible();
    await checkPage(page);
  });

  for (const installed of [false, true])
    test(`an allowed alert from the ${installed ? 'installed app' : 'browser'} comes once, only out of sight and without private details (TBL-019)`, async ({ page }) => {
      await browserThat(page, 'granted', installed);
      await page.clock.install();
      await inbox(page);
      await page.getByRole('button', { name: 'Turn on alerts' }).click();
      await expect(page.getByRole('button', { name: 'Turn off alerts' })).toBeVisible();
      let unread = 0;
      await page.route('**/v1/me/notices?limit=30', async (route) => {
        const item = (n: number) => ({
          id: `ntc_${n}`,
          kind: 'visit_confirmed',
          params: {},
          at: 1_800_000_000 + n,
          unread: true,
          visitId: null,
          branchId: null,
          code: 'RAHASIA1',
          starts: 1_800_100_000,
          service: { id: 'Potong rambut', en: 'Haircut' },
          branch: 'Kemang',
          timeZone: 'Asia/Jakarta',
          client: null,
        });
        await route.fulfill({ json: { items: Array.from({ length: unread }, (_, i) => item(unread - i)), unread, next: null } });
      });
      const shown = () => page.evaluate(() => (window as unknown as { shown: { title: string; body: string }[] }).shown);
      const hide = (hidden: boolean) => page.evaluate((h) => Object.defineProperty(document, 'hidden', { value: h, configurable: true }), hidden);
      const pass = async () => {
        const answer = page.waitForResponse('**/v1/me/notices?limit=30');
        await page.clock.fastForward('02:05');
        await (await answer).finished();
        // The page hands an answer on with a timer. Hiding it before that would make this news of a hidden page.
        await page.clock.runFor(200);
      };
      await pass();
      // In sight, the page itself is enough.
      unread = 1;
      await pass();
      expect(await shown()).toEqual([]);
      await hide(true);
      unread = 2;
      await pass();
      await expect.poll(shown).toEqual([{ title: 'The Beautee Library', body: 'There is something new for you.' }]);
      await pass();
      expect(await shown()).toHaveLength(1);
      await hide(false);
      await page.getByRole('button', { name: 'Turn off alerts' }).click();
      await hide(true);
      unread = 3;
      await page.clock.fastForward('10:00');
      expect(await shown()).toHaveLength(1);
    });
});

test.describe('at the desk', () => {
  test.use(as('desk'));
  /** The private link of a visit, as reception hands it over. */
  async function linkOf(page: Page, name: string, clock: string) {
    const visit = await book(name, at(31, clock), 'brows', 'sinta');
    await page.goto(`/team/calendar?visit=${visit.id}`);
    await page.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Private link' }).click();
    await page.getByRole('button', { name: 'Make a link' }).click();
    const box = page.getByLabel(/Link for/);
    await expect(box).toHaveValue(/\/visit#/);
    return box;
  }
  const share = (page: Page, name: 'AbortError' | 'NotAllowedError') =>
    page.addInitScript((name) => {
      Object.defineProperty(navigator, 'share', { value: () => Promise.reject(new DOMException('No', name)), configurable: true });
    }, name);

  test('a refused share menu leaves the link on the clipboard, and a closed one does nothing (TBL-019)', async ({ page }) => {
    await keepClipboard(page);
    await share(page, 'NotAllowedError');
    const box = await linkOf(page, 'Tia Bagi', '09:00');
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await expect(page.getByText('Link copied.')).toBeVisible();
    expect(await copied(page)).toBe(await box.inputValue());

    await share(page, 'AbortError');
    await linkOf(page, 'Tia Tutup', '10:00');
    await page.getByRole('button', { name: 'Share', exact: true }).click();
    await page.evaluate(() => new Promise((go) => setTimeout(go, 300)));
    expect(await copied(page)).toBe('');
    await expect(page.getByText('Link copied.')).toHaveCount(0);
  });

  test('without sharing or a clipboard the link itself is there to select (TBL-019)', async ({ page }) => {
    await denyClipboard(page);
    await page.addInitScript(() => Object.defineProperty(navigator, 'share', { value: undefined }));
    const box = await linkOf(page, 'Tia Salin', '11:00');
    await expect(page.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Copy', exact: true }).click();
    await expect(page.getByText('Copying did not work. Select the text and copy it yourself.')).toBeVisible();
    await box.focus();
    expect(await page.evaluate(() => getSelection()?.toString())).toMatch(/\/visit#[\w-]{43}$/);
  });
});

test.describe('for the team', () => {
  test.use(as('owner'));
  test('the bell offers alerts too, and says where news is when the browser has none (TBL-019)', async ({ page }) => {
    await page.addInitScript(() => Reflect.deleteProperty(window, 'Notification'));
    await page.goto('/team/access');
    await page.getByRole('button', { name: /^Notices/ }).click();
    await expect(page.getByRole('dialog', { name: 'Notices' }).getByText('This browser cannot show alerts. All your news stays here.')).toBeVisible();
    await checkPage(page);
  });
  test('a one-time link that cannot be copied says so and stays readable (TBL-019)', async ({ page }) => {
    await denyClipboard(page);
    await page.goto('/team/access');
    await page.getByRole('button', { name: 'Invite to sign in' }).click();
    const sheet = page.getByRole('dialog');
    const handle = `salin${Date.now()}@example.test`;
    await sheet.getByLabel('Name', { exact: true }).fill('Citra Salin');
    await sheet.getByLabel('Email').fill(handle);
    await sheet
      .getByRole('group', { name: 'Kemang' })
      .getByRole('checkbox', { name: /Reception/ })
      .check();
    await sheet.getByRole('button', { name: 'Make the link' }).click();
    await sheet.getByRole('button', { name: 'Copy link' }).click();
    await expect(sheet.getByRole('status').filter({ hasText: 'Copying did not work.' })).toBeVisible();
    await expect(sheet.getByLabel('Link')).toHaveValue(/\/team\/invite#.{20,}/);
    await checkPage(page);
    await sheet.getByRole('button', { name: 'Close' }).last().click();
    await page.getByRole('button', { name: 'Cancel link for Citra Salin' }).click();
    await expect(page.getByText(handle)).toHaveCount(0);
  });
});

test('the icon of the installed app counts new notices for the team, and signing out clears it (TBL-019)', async ({ page }) => {
  await page.addInitScript(() => {
    const marks: number[] = [];
    Object.assign(window, { marks });
    Object.defineProperty(navigator, 'setAppBadge', { value: async (n: number) => void marks.push(n) });
  });
  const mark = () => page.evaluate(() => (window as unknown as { marks: number[] }).marks.at(-1));
  await page.route(/\/v1\/me\/notices(\?|$)/, (route) => route.fulfill({ json: { items: [], unread: 3 } }));
  await enter(page, (await colleague('Sinta Ikon')).api);
  await page.goto('/team');
  await expect.poll(mark).toBe(3);
  await page.getByRole('button', { name: 'Sinta Ikon' }).click();
  await page.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/team\/login/);
  await expect.poll(mark).toBe(0);
  // The next time the app is opened from its icon, it starts where this person signs in.
  await page.goto('/?source=app');
  await expect(page.getByRole('button', { name: 'Sign in to the workspace' })).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'For the salon team' })).toBeVisible();
});

test('a guest opens the installed app on the first page of the site (TBL-019)', async ({ page }) => {
  await page.goto('/?source=app');
  await expect(page.getByRole('link', { name: 'For the salon team' })).toBeVisible();
});

test('the menu of the installed app opens pages that exist (TBL-019)', async ({ page }) => {
  const { shortcuts } = await (await page.request.get('/manifest.webmanifest')).json();
  expect(shortcuts.map((s: { url: string }) => s.url)).toEqual(['/book', '/visits', '/team']);
  for (const { url } of shortcuts) {
    await page.goto(url);
    await expect(page.getByRole('heading', { level: 1 })).not.toHaveText(/not here|not found/i);
  }
});
