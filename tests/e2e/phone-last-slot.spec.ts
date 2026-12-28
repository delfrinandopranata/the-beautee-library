import type { Browser, Page } from '@playwright/test';
import { type Colleague, colleague, person } from './care-scene.ts';
import { at, day, outlet, phone } from './desk-scene.ts';
import { BASE, salon } from './env.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { Visitor } from './salon.ts';

/**
 * The last free time of a day, asked for by two people at once. Every name and number here is made up, and messages
 * stay in the salon's own list. The practitioner belongs to this file, so nobody else's test takes the time.
 */
const LAST = 40;
const NEXT = LAST + 1;
let who: Colleague;
test.beforeAll(async () => {
  who = await colleague(`Wulan ${Date.now() % 10_000}`);
  const owner = await person('owner');
  // Exactly one haircut fits on this day.
  await owner.post(`${outlet()}/team/${who.staffId}/exceptions`, { date: day(LAST), entries: [{ kind: 'work', starts: 600, ends: 645 }] });
});

const booked = async (name: string, start: number) => {
  const r = await (await person('desk')).post(`${outlet()}/visits`, {
    selections: [{ serviceId: salon().service.cut, optionIds: [], staffId: who.staffId }],
    start,
    contact: { name, phone: phone(), email: '', preference: 'whatsapp' },
    source: 'reception',
    termsExplained: true,
  });
  return { id: r.visitId as string, token: r.token as string, start };
};
const visit = async (id: string) => (await person('desk')).get(`${outlet()}/visits/${id}`);
/** Everyone who has this practitioner at the last time, whatever way they came. */
const holders = async (): Promise<string[]> => {
  const { items } = await (await person('desk')).get(`${outlet()}/calendar?from=${at(LAST, '00:00')}&to=${at(LAST + 1, '00:00')}`);
  return items.filter((i: { staffId: string }) => i.staffId === who.staffId).map((i: { visitId: string }) => i.visitId);
};
const guestPage = async (browser: Browser, like: Page) => {
  const context = await browser.newContext({ viewport: like.viewportSize(), locale: 'en-GB' });
  await context.addInitScript(() => localStorage.setItem('tbl.locale', 'en'));
  return context.newPage();
};
const nextDate = () => new RegExp(`^\\w{3}, ${new Date(at(NEXT, '12:00') * 1000).getUTCDate()} `);
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Change the time' });
const moveButton = (page: Page) => dialog(page).getByRole('button', { name: /^Move to/ });

test('two guests move to the last time at once: one gets it, the other keeps the old time and finds another (TBL-034, TBL-037)', async ({ browser, page }) => {
  const own = [await booked('Tamu Contoh A', at(LAST - 1, '09:00')), await booked('Tamu Contoh B', at(LAST - 1, '11:00'))] as const;
  const pages = [page, await guestPage(browser, page)] as const;
  for (const [i, p] of pages.entries()) {
    await p.goto(`/visit#${own[i as 0 | 1].token}`);
    await p.getByRole('button', { name: 'Change the time' }).click();
    await dialog(p).getByLabel('Date').fill(day(LAST));
    await dialog(p).getByText('10:00', { exact: true }).click();
  }
  await Promise.all(pages.map((p) => moveButton(p).click()));

  const won = (p: Page) => p.getByText('Your visit was moved');
  const missed = (p: Page) => dialog(p).getByText('This time was just taken');
  await Promise.all(pages.map((p) => expect(won(p).or(missed(p)).first()).toBeVisible()));
  const winner = (await won(pages[0]).isVisible()) ? 0 : 1;
  const loser = winner === 0 ? 1 : 0;
  const left = pages[loser];
  await expect(missed(left)).toBeVisible();
  expect(await holders()).toEqual([own[winner].id]);
  expect((await visit(own[loser].id)).starts).toBe(own[loser].start);

  // The page says that nothing was lost, and the keyboard goes on from there.
  const kept = dialog(left).getByText(/^Your visit on .* at \d\d:00 has not changed\./);
  await expect(kept).toBeInViewport();
  expect(await left.evaluate(() => document.activeElement?.textContent)).toContain('This time was just taken');
  await expect(dialog(left).getByText('This date is full')).toBeVisible();
  await checkPage(left);
  // The next free date is one press away. The message was about the other time, so it goes.
  await dialog(left).getByRole('button', { name: nextDate() }).click();
  await expect(missed(left)).toHaveCount(0);
  await dialog(left).getByText('10:00', { exact: true }).click();
  await moveButton(left).click();
  await expect(won(left)).toBeVisible();
  expect((await visit(own[loser].id)).starts).toBe(at(NEXT, '10:00'));

  // Whoever has the last time gives it back, and then it is free for the next guest.
  const first = pages[winner];
  await first.getByRole('button', { name: 'Cancel the visit' }).click();
  await first.getByRole('dialog', { name: 'Cancel this visit?' }).getByRole('button', { name: 'Cancel the visit' }).click();
  await expect(first.getByRole('heading', { name: 'This visit was cancelled' })).toBeVisible();
  const next = await new Visitor(BASE).open();
  const selections = [{ serviceId: salon().service.cut, optionIds: [], staffId: who.staffId }];
  const { slots } = await next.post('/v1/availability', { branchId: salon().branch, selections, date: day(LAST) });
  expect(slots.map((x: { start: number }) => x.start)).toEqual([at(LAST, '10:00')]);
  await pages[1].context().close();
});
