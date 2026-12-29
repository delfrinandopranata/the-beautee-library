import type { Locator, Page } from '@playwright/test';
import { bookVisit, colleague, outlet, person } from './care-scene.ts';
import { as, salon } from './env.ts';
import { bill, ensureDrawer, pay, product, retail } from './finance-scene.ts';
import { checkPage, expect, expectUncovered, test } from './fixtures.ts';

/** The five widths of the design guide. 1024 is a tablet held sideways, so it is also short. */
const SIZES = [
  [320, 568],
  [390, 844],
  [768, 1024],
  [1024, 768],
  [1440, 900],
] as const;
/** An on-screen keyboard leaves about this much of a phone. */
const WITH_KEYBOARD = { width: 390, height: 420 };

const inIndonesian = (page: Page) => page.addInitScript(() => localStorage.setItem('tbl.locale', 'id'));

/** The text size a person sets in the browser. Unlike a style, it also moves the widths at which a page changes. */
async function largeText(page: Page) {
  const browser = await page.context().newCDPSession(page);
  await browser.send('Page.enable');
  await browser.send('Page.setFontSizes', { fontSizes: { standard: 32 } });
}

/** Indonesian words are longer, so they are the harder case for every width. */
async function everySize(page: Page, path: string, action: () => ReturnType<Page['getByRole']>) {
  await inIndonesian(page);
  await page.goto(path);
  for (const [width, height] of SIZES) {
    await test.step(`${width} px`, async () => {
      await page.setViewportSize({ width, height });
      await expect(action()).toBeVisible();
      await checkPage(page);
      await expectUncovered(action());
    });
  }
}

/** Fields a person can use. Radix keeps a hidden native input beside each of its own checkboxes and radios. */
const FIELDS = 'input:visible:not([aria-hidden="true"]), textarea:visible';

test.describe('client pages', () => {
  test('TBL-015 home, service and booking fit five sizes with their main action in reach', async ({ page }) => {
    const s = salon();
    await everySize(page, '/', () => page.getByRole('link', { name: 'Pesan kunjungan' }));
    await everySize(page, '/services/balayage', () => page.getByRole('link', { name: 'Pesan layanan ini' }));
    await everySize(page, `/book?pick=${s.service.colour}..`, () => page.getByRole('button', { name: 'Cari jam' }).filter({ visible: true }));
  });

  test('TBL-015 the last field and the confirm button stay in reach above the keyboard', async ({ page }) => {
    const s = salon();
    await page.goto(`/book?pick=${s.service.brows}..&step=time`);
    await page.setViewportSize(WITH_KEYBOARD);
    // Other tests take the first free time.
    const late = page.getByRole('radiogroup', { name: 'Start time' }).getByRole('radio').last();
    // This week's times are on the page until next week's are asked for, and must not be taken for them.
    await expect(late).toBeVisible();
    const nextWeek = page.waitForResponse('**/v1/availability');
    await page.getByRole('button', { name: 'Next week' }).click();
    await nextWeek;
    await expectUncovered(late);
    await late.click();
    const take = page.getByRole('button', { name: /^Take / });
    await expectUncovered(take);
    await take.click();
    await expect(page.getByRole('heading', { name: 'Review and confirm' })).toBeVisible();
    for (const field of await page.locator('main form').locator(FIELDS).all()) {
      await field.focus();
      await expectUncovered(field);
    }
    await expectUncovered(page.getByRole('button', { name: 'Confirm visit' }));
  });

  test('TBL-015 a phone shows the week in one row and the first start times without scrolling', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/book?pick=${salon().service.brows}..&step=time`);
    await page.getByRole('button', { name: 'Next week' }).click();
    const week = page.getByRole('radiogroup', { name: 'Day', exact: true }).getByRole('radio');
    await expect(week).toHaveCount(7);
    expect(new Set(await week.evaluateAll((days) => days.map((d) => d.getBoundingClientRect().top))).size).toBe(1);
    const first = page.getByRole('radiogroup', { name: 'Start time' }).getByRole('radio').first();
    await expect(first).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => scrollY)).toBe(0);
    const dock = await page.locator('[data-dock]').boundingBox();
    const time = await first.boundingBox();
    expect((time?.y ?? 0) + (time?.height ?? 0)).toBeLessThan(dock?.y ?? 0);
    await checkPage(page);
  });

  test('TBL-041 the first choice of a day keeps the page and the focus, without loading the menu again', async ({ page }) => {
    let menus = 0;
    page.on('request', (r) => {
      if (new URL(r.url()).pathname === '/v1/catalog') menus++;
    });
    await page.goto(`/book?pick=${salon().service.brows}..&step=time`);
    const next = page.getByRole('button', { name: 'Next week' });
    await next.focus();
    const times = page.waitForResponse('**/v1/availability');
    await next.press('Enter');
    await expect(page).toHaveURL(/branch=/);
    await times;
    await expect(next).toBeFocused();
    expect(menus).toBe(1);
  });

  test('TBL-015 with text at twice the size the bar at the bottom leaves most of the page free', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ['/services/balayage', `/book?pick=${salon().service.colour}..`]) {
      await page.goto(path);
      await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
      const dock = page.locator('[data-dock]');
      await expect(dock).toBeVisible();
      expect((await dock.boundingBox())?.height, path).toBeLessThan(844 * 0.4);
    }
  });

  test('TBL-015 text at twice the size keeps every page inside the screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of ['/', '/services/balayage', '/book', '/account']) {
      await page.goto(path);
      await page.addStyleTag({ content: 'html { font-size: 200% !important }' });
      await checkPage(page);
    }
  });

  test('TBL-015 the menu at the bottom keeps its words apart in large text', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await inIndonesian(page);
    await largeText(page);
    await page.goto('/visits');
    const links = page.getByRole('navigation', { name: 'Menu' }).getByRole('link');
    await expect(links).toHaveCount(3);
    for (const link of await links.all()) expect(await link.evaluate((e) => e.scrollWidth - e.clientWidth), (await link.textContent()) ?? '').toBe(0);
  });

  test('TBL-015 guest pages share the edges of the home page on a wide screen', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    const photo = await page.locator('main picture').boundingBox();
    const menu = await page.getByRole('heading', { level: 1 }).boundingBox();
    for (const path of ['/services/balayage', '/people/rani', '/account', '/waitlist', '/privacy']) {
      await page.goto(path);
      const title = page.getByRole('heading', { level: 1 });
      await expect(title).toBeVisible();
      expect((await title.boundingBox())?.x, `${path} title`).toBeCloseTo(photo?.x ?? 0, 0);
      const content = page.locator('.spread > :not(header, [data-left])').first();
      expect((await content.boundingBox())?.x, `${path} content`).toBeCloseTo(menu?.x ?? 0, 0);
    }
  });

  test('TBL-015 the menu links stay in reach and mark the chapter being read', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    const link = page.getByRole('navigation', { name: 'Kinds of service' }).getByRole('link', { name: 'Hair' });
    await link.click();
    await expect(page.getByRole('heading', { level: 2, name: 'Hair' })).toBeInViewport({ ratio: 1 });
    await expect(link).toHaveAttribute('aria-current', 'location');
    await expectUncovered(link);
    await expectUncovered(page.getByRole('link', { name: /^Balayage/ }));
    await checkPage(page);
  });

  test('TBL-016 with reduced motion nothing moves', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/visits');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const slow = await page.evaluate(
      () =>
        [...document.querySelectorAll('*')].filter((e) => {
          const c = getComputedStyle(e);
          return Number.parseFloat(c.transitionDuration) > 0.001 || Number.parseFloat(c.animationDuration) > 0.001;
        }).length,
    );
    expect(slow).toBe(0);
  });
});

test.describe('team pages', () => {
  test.use(as('desk'));

  test('TBL-015 calendar, arrivals and a new visit fit five sizes, with long names', async ({ page }) => {
    // Soon, because a visit hours ahead would pass midnight in the evening and be refused.
    await bookVisit('cut', (await colleague('Rarasati Lebar')).staffId, 'Anindya Prameswari Kusumawardhani Suryaningrat', 30);
    await everySize(page, '/team/calendar', () => page.getByRole('link', { name: 'Kunjungan baru' }));
    await everySize(page, '/team/calendar?view=week', () => page.getByRole('link', { name: 'Kunjungan baru' }));
    await everySize(page, '/team/arrivals', () => page.getByRole('button', { name: 'Tambah tamu langsung' }));
    // Below the desk layout the same place holds the button that leads to what is still missing.
    await everySize(page, '/team/calendar/new', () => page.getByRole('button', { name: /^(Simpan kunjungan|Lanjut)$/ }));
  });

  test('TBL-015 the service editor keeps its fields whole beside the preview', async ({ browser }) => {
    const context = await browser.newContext({ ...as('owner'), serviceWorkers: 'block' });
    const page = await context.newPage();
    await inIndonesian(page);
    await page.goto(`/team/services/${salon().service.balayage}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Balayage' })).toBeVisible();
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await checkPage(page);
      const cut = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('#service label, #service input:not([type=checkbox], [type=radio]), aside[aria-label] p > span:not([aria-hidden])')]
          .filter((e) => e.offsetWidth > 0 && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline')
          .map((e) => e.id || e.textContent),
      );
      expect(cut, `cut off at ${width} px`).toEqual([]);
      const overlap = await page.evaluate(() => {
        const labels = [...document.querySelectorAll('#service fieldset label')].map((e) => {
          const text = document.createRange();
          text.selectNodeContents(e);
          return { name: e.textContent, r: text.getBoundingClientRect() };
        });
        const boxes = [...document.querySelectorAll('#service fieldset [role=checkbox]')].map((e) => e.getBoundingClientRect());
        return labels.filter(({ r }) => r.width > 0 && boxes.some((b) => b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top)).map((l) => l.name);
      });
      expect(overlap, `labels under a box at ${width} px`).toEqual([]);
    }
    await context.close();
  });

  test('TBL-020 the checkout button is never covered, and the check fails when it is', async ({ page }) => {
    const b = await bill([product(await retail('Sampo rambut berwarna', 185_000))]);
    const cash = () => page.getByRole('button', { name: 'Tunai', exact: true });
    await everySize(page, `/team/till/${b.id}`, cash);
    // Prove that the check notices a cover, so that a pass means something.
    await page.evaluate(() => {
      const bar = document.createElement('div');
      bar.className = 'planted-cover';
      bar.style.cssText = 'position:fixed;inset:0;z-index:999;background:#fff';
      document.body.append(bar);
    });
    await expect(expectUncovered(cash())).rejects.toThrow(/planted-cover/);
    await page.evaluate(() => document.querySelector('.planted-cover')?.remove());
    await expectUncovered(cash());
  });

  test('TBL-020 TBL-061 an open bill keeps its button on the screen, and can be discarded', async ({ page }) => {
    const desk = await person('desk');
    const { id } = await desk.post(`${outlet()}/sales`, { visitId: null });
    const { version } = await desk.get(`${outlet()}/sales/${id}`);
    const lines = [product(await retail('Masker keratin untuk rambut kering', 1_285_000), 3)];
    await desk.put(`${outlet()}/sales/${id}/cart`, { clientId: null, lines, splits: {}, promo: null, tips: [], discounts: [], version });
    await everySize(page, `/team/till/${id}`, () => page.getByRole('button', { name: 'Terbitkan tagihan' }).filter({ visible: true }));
    await page.setViewportSize({ width: 390, height: 844 });
    const discard = page.getByRole('button', { name: 'Hapus tagihan ini' });
    await expectUncovered(discard);
    await discard.click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Hapus tagihan ini' }).click();
    await expect(page).toHaveURL(/\/team\/till$/);
  });

  test('TBL-015 a payment panel keeps its button above the keyboard', async ({ page }) => {
    const b = await bill([product(await retail('Minyak kutikula', 95_000))]);
    await page.goto(`/team/till/${b.id}`);
    await page.getByRole('button', { name: 'Cash', exact: true }).click();
    await page.setViewportSize(WITH_KEYBOARD);
    const panel = page.getByRole('dialog');
    for (const field of await panel.locator(FIELDS).all()) {
      await field.focus();
      await expectUncovered(field);
    }
    await expectUncovered(panel.locator('footer button').last());
  });

  test('TBL-016 a panel that first loads still returns focus to its button', async ({ page }) => {
    const b = await bill([product(await retail('Serum rambut', 120_000))]);
    await ensureDrawer();
    await pay(b.id, 'cash');
    await page.goto(`/team/till/${b.id}`);
    const refund = page.getByRole('button', { name: 'Refund', exact: true });
    await refund.press('Enter');
    await expect(page.getByRole('dialog').getByRole('textbox').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(refund).toBeFocused();
  });

  test('TBL-016 closing a panel returns focus to the button that opened it', async ({ page }) => {
    await page.goto('/team/arrivals');
    const add = page.getByRole('button', { name: 'Add a walk-in' });
    await add.press('Enter');
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(add).toBeFocused();
  });
});

test.describe('the team with other needs', () => {
  test.use(as('owner'));

  test('TBL-015 labels and buttons of the team stay on a phone in large text', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await inIndonesian(page);
    await largeText(page);
    for (const path of ['/team/open-close', '/team/people', '/team/prepaid']) {
      await page.goto(path);
      await checkPage(page);
      const outside = await page
        .locator('main :is(button, span, p, a):visible')
        .evaluateAll((all) =>
          all.filter((e) => e.getBoundingClientRect().width > 1 && e.getBoundingClientRect().right > innerWidth && !e.closest('.overflow-x-auto')).map((e) => e.textContent),
        );
      expect(outside, path).toEqual([]);
    }
  });

  test('TBL-015 a tab and what it opens both show where the keyboard is', async ({ page }) => {
    await page.goto('/team/cases');
    await page.getByRole('tab', { selected: true }).focus();
    await page.keyboard.press('Tab');
    const panel = page.getByRole('tabpanel');
    await expect(panel).toBeFocused();
    await expect(panel).toHaveCSS('outline-style', 'solid');
  });

  test('TBL-015 a tap beside a panel does not throw away what was written', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/team/expenses');
    const open = page.getByRole('button', { name: 'Add an expense' });
    const panel = page.getByRole('dialog', { name: 'Add an expense' });
    const question = page.getByRole('alertdialog', { name: 'Close without saving?' });
    // Nothing written, nothing to ask.
    await open.click();
    await expect(panel).toBeVisible();
    await page.mouse.click(195, 20);
    await expect(panel).toBeHidden();

    await open.click();
    const field = panel.getByRole('textbox').first();
    await field.fill('Air galon');
    await page.mouse.click(195, 20);
    await expect(question).toBeVisible();
    await checkPage(page);
    await question.getByRole('button', { name: 'Back' }).click();
    await expect(field).toHaveValue('Air galon');
    await expect(field).toBeFocused();
    await page.keyboard.press('Escape');
    await question.getByRole('button', { name: 'Close' }).click();
    await expect(panel).toBeHidden();
    await expect(open).toBeFocused();

    // The button is pressed on purpose, so it closes at once.
    await open.click();
    await panel.getByRole('textbox').first().fill('Air galon');
    await panel.getByRole('button', { name: 'Close' }).click();
    await expect(panel).toBeHidden();
    await expect(question).toBeHidden();
  });

  test('TBL-015 back closes the panel and keeps the page', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/team/till');
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.getByRole('dialog').getByRole('link', { name: 'Expenses' }).click();
    const open = page.getByRole('button', { name: 'Add an expense' });
    const panel = page.getByRole('dialog', { name: 'Add an expense' });
    const question = page.getByRole('alertdialog', { name: 'Close without saving?' });
    await open.click();
    await expect(panel).toBeVisible();
    await page.goBack();
    await expect(panel).toBeHidden();
    await expect(page).toHaveURL(/\/team\/expenses$/);

    await open.click();
    const field = panel.getByRole('textbox').first();
    await field.fill('Air galon');
    await page.goBack();
    await expect(question).toBeVisible();
    await page.goBack();
    await expect(question).toBeHidden();
    await expect(field).toHaveValue('Air galon');
    await page.goBack();
    await question.getByRole('button', { name: 'Close' }).click();
    await expect(panel).toBeHidden();
    await expect(page).toHaveURL(/\/team\/expenses$/);

    // Without a panel, back is back.
    await page.goBack();
    await expect(page).toHaveURL(/\/team\/till$/);
  });

  test('TBL-015 back closes a visit that is part of the address', async ({ page }) => {
    const v = await bookVisit('cut', (await colleague('Tuti Kembali')).staffId, 'Sari Kembali', 30);
    await page.goto('/team/till');
    await page.goto('/team/calendar');
    await page.getByRole('button', { name: 'Find', exact: true }).click();
    await page.getByLabel('Find a visit or client').fill(v.code);
    await page.keyboard.press('Enter');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /Sari Kembali/ })
      .click();
    const drawer = page.getByRole('dialog', { name: 'Sari Kembali' });
    await expect(drawer).toBeVisible();
    await page.goBack();
    await expect(drawer).toBeHidden();
    await expect(page).toHaveURL(/\/team\/calendar/);
  });

  test('TBL-015 a phone held sideways keeps most of its height for the page', async ({ page }) => {
    await page.setViewportSize({ width: 740, height: 360 });
    await page.goto('/team/ledger');
    const top = page.getByRole('banner');
    await expect(top).toBeInViewport();
    await page.evaluate(() => scrollTo(0, 300));
    await expect(top).not.toBeInViewport();

    // The fields scroll past the heading of a panel, and its buttons stay.
    await page.goto('/team/operations');
    await page.getByRole('button', { name: 'Record a drill' }).click();
    const panel = page.getByRole('dialog');
    const save = panel.locator('footer button').last();
    await expect(save).toBeInViewport({ ratio: 1 });
    for (const field of await panel.locator('input, textarea').all()) {
      await field.focus();
      await expectUncovered(field);
    }
    await expect(panel.getByRole('heading').first()).not.toBeInViewport();
    await expect(save).toBeInViewport({ ratio: 1 });
  });

  test('TBL-015 high contrast colours still show what is chosen, and what is a button', async ({ page }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    const style = (at: Locator, name: string) => at.evaluate((e, n) => getComputedStyle(e).getPropertyValue(n), name);
    await page.goto('/team/marketing');
    const tabs = page.getByRole('tab');
    await expect(tabs.first()).toBeVisible();
    const on = await style(page.getByRole('tab', { selected: true }), 'border-bottom-color');
    const off = await style(page.getByRole('tab', { selected: false }).first(), 'border-bottom-color');
    expect(on).not.toBe(off);
    expect(off).toBe(await style(page.locator('body'), 'background-color'));

    // A main button has an edge.
    await page.goto('/team/calendar');
    expect(await style(page.getByRole('main').getByRole('link', { name: 'New visit' }), 'border-top-width')).toBe('2px');

    // A note has an edge too, since its colour is gone.
    await page.goto('/team/till-settings');
    expect(
      await style(
        page
          .getByRole('main')
          .locator('div', { has: page.locator('> svg') })
          .filter({ hasText: 'Automatic confirmation is off' })
          .last(),
        'border-top-width',
      ),
    ).toBe('1px');

    // The knob of a switch stands out, and the switch itself shows whether it is on.
    await page.goto('/team/gallery');
    const knob = page.getByRole('switch').first().locator('span');
    await expect(knob).toBeVisible();
    expect(await style(knob, 'background-color')).not.toBe(await style(page.getByRole('switch').first(), 'background-color'));
    const fills = await page.getByRole('switch').evaluateAll((all) => all.map((e) => [e.getAttribute('aria-checked'), getComputedStyle(e).backgroundColor]));
    expect(new Set(fills.map(([, fill]) => fill)).size).toBe(new Set(fills.map(([state]) => state)).size);

    // The marked item of a menu.
    await page.getByRole('button', { name: 'Language, Appearance' }).first().press('Enter');
    await expect(page.locator('[role^=menuitem][data-highlighted]')).toHaveCSS('outline-style', 'solid');
  });

  test('TBL-015 a phone neither zooms into a long code nor corrects it', async ({ page }) => {
    await page.goto('/team/till-settings');
    const code = page.getByLabel('Text of the salon’s static QRIS code');
    await expect(code).toHaveCSS('font-size', '16px');
    await expect(code).toHaveAttribute('autocapitalize', 'none');
    await expect(code).toHaveAttribute('spellcheck', 'false');
  });
});

test('TBL-015 a form says what is wrong under the field and in the language of the app', async ({ page }) => {
  await page.goto('/account');
  const email = page.getByLabel('Email', { exact: true });
  const send = page.getByRole('tabpanel').getByRole('button', { name: 'Sign in' });
  await send.click();
  await expect(email).toBeFocused();
  await expect(email).toHaveAccessibleDescription(/Fill this in\./);
  await expect(page.getByLabel('Password', { exact: true })).toHaveAccessibleDescription(/Fill this in\./);
  await checkPage(page);

  // The text stays until that fault is gone, and the next fault has its own.
  await email.fill('sari');
  await expect(email).not.toHaveAccessibleDescription(/Fill this in/);
  await email.press('Enter');
  await expect(email).toHaveAccessibleDescription(/Write a full email address/);
  await expect(page.getByRole('alert').filter({ hasText: 'full email address' })).toBeVisible();
  await email.fill('sari@example.com');
  await expect(email).not.toHaveAttribute('aria-invalid');
});

test('TBL-019 a phone turned sideways keeps text and buttons clear of its camera', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'Only Chromium can pretend to have a camera cut-out.');
  await page.setViewportSize({ width: 874, height: 402 });
  const device = await page.context().newCDPSession(page);
  await device.send('Emulation.setSafeAreaInsetsOverride', { insets: { left: 62, right: 62, bottom: 20 } });
  const clear = async () => {
    const [left, right] = await page.evaluate(() => {
      const boxes = [...document.querySelectorAll('h1, h2, a, button, input, select, p')]
        .filter((e) => (e as HTMLElement).checkVisibility({ visibilityProperty: true }) && !e.closest('.sr-only'))
        .map((e) => e.getBoundingClientRect())
        .filter((r) => r.width > 1);
      return [Math.min(...boxes.map((r) => r.left)), Math.max(...boxes.map((r) => r.right))];
    });
    expect(left).toBeGreaterThanOrEqual(62);
    expect(right).toBeLessThanOrEqual(874 - 62);
  };
  await page.goto(`/book?pick=${salon().service.brows}..&step=time`);
  await expect(page.getByRole('radiogroup', { name: 'Start time' })).toBeVisible();
  await clear();
  // What the bar says starts where the page starts.
  const [title, total] = [await page.getByRole('heading', { level: 1 }).boundingBox(), await page.locator('[data-dock] .tabular').first().boundingBox()];
  expect(total?.x).toBe(title?.x);
  // The bar itself still reaches both edges.
  expect(await page.locator('[data-dock]').boundingBox()).toMatchObject({ x: 0, width: 874 });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await clear();
});

test('TBL-021 the bar under a service keeps its price whole and never covers the end of the page', async ({ page }) => {
  await inIndonesian(page);
  for (const width of [213, 320, 360, 390]) {
    await page.setViewportSize({ width, height: 640 });
    await page.goto('/services/balayage');
    const bar = page.locator('[data-dock]');
    await expect(bar).toBeVisible();
    // The price may part at its dash only, so its narrowest line is as wide as one whole amount.
    const lines = await bar.locator('.tabular').evaluate((e) => {
      const range = document.createRange();
      range.selectNodeContents(e);
      return range.getClientRects().length;
    });
    expect(lines, `${width} px`).toBeLessThanOrEqual(2);
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    const last = page.getByRole('contentinfo').getByRole('link').last();
    await expect(async () => {
      const [link, dock] = [await last.boundingBox(), await bar.boundingBox()];
      expect((link?.y ?? 0) + (link?.height ?? 0), `${width} px`).toBeLessThanOrEqual(dock?.y ?? 0);
    }).toPass({ timeout: 5000 });
  }
  // A tablet shows the bar while booking.
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto(`/book?pick=${salon().service.cut}..&step=time`);
  await expect(page.locator('[data-dock]')).toBeVisible();
  await expect(async () => {
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    const [link, dock] = [await page.getByRole('contentinfo').getByRole('link').last().boundingBox(), await page.locator('[data-dock]').boundingBox()];
    expect((link?.y ?? 0) + (link?.height ?? 0)).toBeLessThanOrEqual(dock?.y ?? 0);
  }).toPass({ timeout: 5000 });
});

test('TBL-021 a long service name takes a second line and leaves its price at the edge', async ({ page }) => {
  const long = 'Keratin Smoothing Treatment';
  await page.route('**/v1/**', async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, body: (await answer.text()).replaceAll('"Gel manicure"', `"${long}"`) });
  });
  await page.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 700 });
    for (const path of ['/', '/book']) {
      await page.goto(path);
      const line = page.getByRole('listitem').filter({ hasText: long }).first();
      const [name, price] = [await line.getByText(long, { exact: true }).boundingBox(), await line.locator('.tabular').first().boundingBox()];
      expect(name && price, `${path} at ${width} px`).toBeTruthy();
      // The price stands on the last line of the name, not below it.
      expect(Math.abs((name?.y ?? 0) + (name?.height ?? 0) - (price?.y ?? 0) - (price?.height ?? 0)), `${path} at ${width} px`).toBeLessThan(6);
      expect((price?.x ?? 0) + (price?.width ?? 0)).toBeLessThanOrEqual(width);
    }
  }
});

test.describe('stock keeper on a small phone', () => {
  test.use(as('stock'));
  test('TBL-013 on a phone turned sideways the bar is low and still names every page', async ({ page }) => {
    await inIndonesian(page);
    for (const [width, height] of [
      [667, 331],
      [874, 340],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page.goto('/team/stock');
      const bar = page.getByRole('navigation', { name: 'Menu utama' });
      const menu = bar.getByRole('button', { name: 'Menu', exact: true });
      await expect(menu).toBeVisible();
      expect((await bar.boundingBox())?.height, `${width} px`).toBeLessThanOrEqual(46);
      for (const item of [...(await bar.getByRole('link').all()), menu]) {
        const box = await item.boundingBox();
        expect(box?.height, `${width} px`).toBeGreaterThanOrEqual(44);
        expect(await item.evaluate((e) => e.scrollWidth - e.clientWidth), `${width} px`).toBeLessThanOrEqual(0);
      }
    }
  });
  test('TBL-013 Menu stays in reach when the names in the bar are too long for the phone', async ({ page }) => {
    await inIndonesian(page);
    for (const width of [213, 320, 390]) {
      await page.setViewportSize({ width, height: 640 });
      await page.goto('/team/stock');
      const menu = page.getByRole('button', { name: 'Menu', exact: true });
      const box = await menu.boundingBox();
      expect((box?.x ?? 0) + (box?.width ?? 0), `${width} px`).toBeLessThanOrEqual(width);
      // The last page in the bar can be reached with the keyboard, and Menu does not lie over it.
      const last = page.getByRole('navigation', { name: 'Menu utama' }).getByRole('link').last();
      await last.focus();
      await expect(async () => {
        const [link, button] = [await last.boundingBox(), await menu.boundingBox()];
        expect((link?.x ?? 0) + (link?.width ?? 0), `${width} px`).toBeLessThanOrEqual((button?.x ?? 0) + 1);
      }).toPass({ timeout: 5000 });
      await menu.click();
      await expect(page.getByRole('dialog', { name: 'Menu' })).toBeVisible();
    }
  });
});

test.describe('words and amounts on a small phone with enlarged text', () => {
  test.use(as('owner'));
  test('TBL-015 stay in one piece', async ({ page, browser }) => {
    await inIndonesian(page);
    await page.setViewportSize({ width: 213, height: 640 });
    const broken = (on: Page) =>
      on.locator('main').evaluate(async (main) => {
        // The fonts of the page are judged, not the ones that stand in while they load.
        await document.fonts.ready;
        const found: string[] = [];
        const walk = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
          if (!n.parentElement?.checkVisibility() || n.parentElement.tagName === 'OPTION') continue;
          for (const m of (n.textContent ?? '').matchAll(/[^\s\-–/@]{3,}/g)) {
            const range = document.createRange();
            range.setStart(n, m.index);
            range.setEnd(n, m.index + m[0].length);
            if (new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1)
              found.push(`${m[0]} in ${n.parentElement.clientWidth} px, ${getComputedStyle(n.parentElement).font}`);
          }
        }
        return found;
      });
    for (const path of ['/team/refunds', '/team/day-sheet', '/team/reports/capacity']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await page.waitForLoadState('networkidle');
      expect(await broken(page), path).toEqual([]);
    }
    // At the ordinary width too, beside the longest labels.
    const visit = await bookVisit('cut', (await colleague('Wening Kusumawardhani')).staffId, 'Ratna Kesuma', 60);
    const { client } = await (await person('desk')).get(`${outlet()}/visits/${visit.id}`);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(`/team/clients/${client.id}`);
    await expect(page.getByText('Bahasa Indonesia')).toBeVisible();
    expect(await broken(page), 'client').toEqual([]);
    // A small laptop shows the same facts in a narrow column, and the whole week beside the menu.
    await page.setViewportSize({ width: 1024, height: 768 });
    expect(await broken(page), 'client on a laptop').toEqual([]);
    await page.goto('/team/roster');
    await expect(page.getByRole('table').getByText('Sepanjang hari').first()).toBeVisible();
    expect(await broken(page), 'roster').toEqual([]);
    const guest = await browser.newPage({ viewport: { width: 213, height: 640 }, storageState: { cookies: [], origins: [] } });
    await inIndonesian(guest);
    for (const path of ['/people/rani', `/book?pick=${salon().service.balayage}..`]) {
      await guest.goto(path);
      await expect(guest.getByRole('heading', { level: 1 })).toBeVisible();
      await guest.waitForLoadState('networkidle');
      expect(await broken(guest), path).toEqual([]);
    }
    await guest.close();
  });

  test('TBL-015 with text at twice the size a form can be filled in and saved on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await inIndonesian(page);
    await largeText(page);
    await page.goto('/team/equipment');
    await page.getByRole('button', { name: 'Tambah tempat atau alat' }).click();
    const sheet = page.getByRole('dialog');
    const save = sheet.locator('footer').getByRole('button').last();
    await expect(save).toBeInViewport({ ratio: 1 });
    for (const field of await sheet.locator('input[type=text]:visible, input:not([type]):visible').all()) {
      await field.focus();
      await expectUncovered(field);
    }
    await checkPage(page);
  });

  test('TBL-015 with text at twice the size the day sheet and the service editor stay inside the screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await inIndonesian(page);
    await largeText(page);
    for (const [path, button] of [
      ['day-sheet', 'Cetak lembar'],
      ['services/new', 'Periksa dan terbitkan'],
    ] as const) {
      await page.goto(`/team/${path}`);
      await expect(page.getByRole('button', { name: button })).toBeInViewport({ ratio: 1 });
      await checkPage(page);
    }
  });
});
