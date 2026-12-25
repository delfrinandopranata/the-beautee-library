import type { Page } from '@playwright/test';
import { as } from './env.ts';
import { person } from './finance-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';

test.use(as('owner'));

/** An outlet that was only just added: no team, chairs, services, visits or sales. */
const mark = crypto.randomUUID().slice(0, 6);
const name = `Cabang ${mark}`;
const slug = `cabang-${mark}`;
test.beforeAll(async () => {
  await (await person('owner')).post('/v1/branches', { name, slug, timeZone: 'Asia/Jakarta' });
});
async function open(page: Page, path: string) {
  await page.goto(path);
  await page.getByLabel('Outlet', { exact: true }).selectOption({ label: name });
}

test('TBL-005 the first page after the setup says what is left and leads there', async ({ page }) => {
  await open(page, '/team/calendar?view=agenda');
  await expect(page.getByText('Steps left before clients can book: 10.')).toBeVisible();
  await expect(page.getByText('Nothing is booked on this date.')).toBeVisible();
  await checkPage(page);
  // Only a filter that someone set is named as the reason.
  await page.goto('/team/calendar?view=agenda&status=completed');
  await expect(page.getByText('Nothing on this date matches the filter.')).toBeVisible();
  await page.getByRole('link', { name: 'Go on getting ready' }).click();
  await expect(page.getByRole('link', { name: 'Set up: Opening hours' })).toBeVisible();
});

test('TBL-014 pages without a team or services say so and lead on', async ({ page }) => {
  await open(page, '/team/attendance');
  await expect(page.getByText('No team members yet')).toBeVisible();
  await checkPage(page);
  await page.goto('/team/calendar/new');
  await page.getByRole('link', { name: 'Add services' }).click();
  await expect(page).toHaveURL(/\/team\/services$/);
  await page.goto('/team/calendar');
  await page.getByRole('button', { name: 'Block time' }).click();
  await expect(page.getByText(/no people or places in this outlet yet/)).toBeVisible();
  await checkPage(page);
  await page.goto('/team/arrivals');
  await expect(page.getByText('Nobody in the queue')).toBeVisible();
  await expect(page.getByText(/0 of 0/)).toHaveCount(0);
});

test('TBL-068 the first drawer does not quote an earlier closing', async ({ page }) => {
  await open(page, '/team/drawer');
  await expect(page.getByText('This is the first time it is opened.')).toBeVisible();
  await page.getByLabel('Starting cash').fill('500000');
  await expect(page.getByRole('radiogroup', { name: 'This cash was' })).toBeVisible();
  await checkPage(page);
});

test('TBL-045 the queue screen of an outlet that is not open says so', async ({ page }) => {
  await page.goto(`/queue/${slug}`);
  await expect(page.getByText('The queue is not open')).toBeVisible();
  await checkPage(page);
});
