import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { as } from './env.ts';
import { expect, test } from './fixtures.ts';

/** What the A11Y Project's checklist asks of a page as a whole and the WCAG rules of checkPage leave open. See docs/reference/ACCESSIBILITY.md. */
async function flaws(page: Page): Promise<string[]> {
  const own = await page.evaluate(() => {
    const out: string[] = [];
    const all = <E extends Element>(selector: string) => [...document.querySelectorAll<E>(selector)];
    const shown = (e: Element) => e.getBoundingClientRect().width > 1;
    const h1 = all('h1').filter(shown).length;
    if (h1 !== 1) out.push(`${h1} main headings`);
    if (document.documentElement.lang !== 'en') out.push(`language ${document.documentElement.lang}`);
    if (!/ \| The Beautee Library$/.test(document.title) && location.pathname !== '/') out.push(`title "${document.title}"`);
    if (/maximum-scale|user-scalable/.test(document.querySelector<HTMLMetaElement>('meta[name=viewport]')?.content ?? '')) out.push('zoom is limited');
    for (const e of all('[title]')) if (!e.closest('svg')) out.push(`tooltip on ${e.tagName}`);
    for (const e of all('[autofocus]')) out.push(`autofocus on ${e.tagName}`);
    for (const a of all<HTMLAnchorElement>('a[target=_blank]'))
      if (!a.textContent?.includes('(opens a new tab)')) out.push(`"${a.textContent}" does not say that it opens a new tab`);
    for (const e of all<HTMLElement>('[tabindex]')) if (e.tabIndex > 0) out.push(`tabindex ${e.tabIndex}`);
    for (const e of all<HTMLTableElement>('table')) if (!e.caption?.textContent) out.push('a table without a caption');
    for (const e of all<HTMLInputElement>('input[type=tel], input[type=email], input[type=password]')) if (!e.autocomplete) out.push(`no autocomplete on ${e.id}`);
    for (const e of all('main p')) if (getComputedStyle(e).textAlign === 'justify') out.push('justified text');
    for (const e of all<HTMLMediaElement>('video, audio')) if (e.autoplay) out.push('media that plays by itself');
    return out;
  });
  const { violations } = await new AxeBuilder({ page }).withTags(['best-practice']).analyze();
  return [...own, ...violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(' ')}`)];
}

async function walk(page: Page, paths: string[]) {
  const found: Record<string, string[]> = {};
  const titles = new Map<string, string>();
  for (const path of paths) {
    await page.goto(path);
    await expect(page.locator('h1').first()).toBeVisible();
    await page.waitForFunction(() => !document.querySelector('.animate-pulse'));
    const here = await flaws(page);
    const title = await page.title();
    if (titles.has(title)) here.push(`the same title as ${titles.get(title)}`);
    titles.set(title, path);
    if (here.length) found[path] = here;
  }
  expect(found).toEqual({});
}

test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem('tbl.locale', 'en')));

test('guest pages follow the accessibility checklist (TBL-016)', async ({ page }) => {
  test.slow();
  await walk(page, ['/', '/book', '/services', '/team', '/visits', '/account', '/account/notices', '/account/reset', '/privacy', '/queue/kemang', '/waitlist']);
});

test.describe('the team', () => {
  test.use(as('owner'));
  for (const [part, pages] of Object.entries({
    'the day': 'calendar arrivals waitlist messages found delays resets day-sheet open-close cases clients follow-up record-access counts',
    money: 'till till-settings deposits drawer refunds prepaid plans settlements expenses ledger payouts commission',
    'the salon':
      'services forms recipes marketing reviews board tasks expiry-dates people roster attendance access security transfers stock stock-value supplier-report purchases equipment reassign',
    'the office': 'overview reports/months reports/outlets reports/ahead reports/durations reports/together outlet operations history privacy',
  }))
    test(`pages for ${part} follow the accessibility checklist (TBL-016)`, async ({ page }) => {
      test.setTimeout(150_000);
      await walk(
        page,
        pages.split(' ').map((p) => `/team/${p}`),
      );
    });
});

test('a refused form moves to the field with the mistake (TBL-016)', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await page.goto('/account');
  await page.getByRole('tab', { name: 'Create an account' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Tamu Sandi');
  await page.getByLabel('Email').fill('tamu.sandi@example.com');
  const password = page.getByLabel('New password');
  await password.fill('pendek');
  await page.getByRole('button', { name: 'Create an account' }).click();
  await expect(password).toBeFocused();
  await expect(password).toHaveAttribute('aria-invalid', 'true');
  await expect(password).toBeInViewport({ ratio: 1 });
});
