import { bookVisit, enter, startVisit } from './care-scene.ts';
import { as, salon } from './env.ts';
import { storedValue } from './finance-scene.ts';
import { checkPage, expect, test } from './fixtures.ts';
import { agree, asGuest, type Colleague, checkQuiet, clientOf, colleague, finished, outlet, paid, person, tick, tickUntil } from './relations-scene.ts';

let who: Colleague;
test.beforeAll(async () => {
  who = await colleague('Laras Klien');
});
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.getItem('tbl.locale') ?? localStorage.setItem('tbl.locale', 'en'));
});
test.use(as('manager'));
const stamp = () => Date.now().toString(36).toUpperCase().slice(-5);

test('finds a client, keeps desk notes and tags, and shows what they spent (TBL-081)', async ({ page }) => {
  const name = `Dewi Profil ${stamp()}`;
  const v = await paid(who, name);
  await page.goto('/team/clients');
  await page.getByLabel('Name or phone number').fill(name);
  await page.getByRole('link', { name }).click();
  await expect(page).toHaveURL(new RegExp(`/team/clients/${v.clientId}$`));
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  await expect(page.getByText('1 completed visit at this outlet')).toBeVisible();
  await expect(page.getByText('Rp180.000').first()).toBeVisible();

  await page.getByLabel('New note').fill('Suka teh melati tanpa gula');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(page.getByText('Suka teh melati tanpa gula')).toBeVisible();
  await page.getByRole('button', { name: /^Remove the note of/ }).click();
  const ask = page.getByRole('alertdialog');
  await expect(ask).toContainText('Suka teh melati tanpa gula');
  await checkQuiet(page);
  await ask.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByText('Suka teh melati tanpa gula')).toBeVisible();
  await page.getByRole('button', { name: /^Remove the note of/ }).click();
  await ask.getByRole('button', { name: 'Remove the note' }).click();
  await expect(page.getByText('Suka teh melati tanpa gula')).toHaveCount(0);
  await page.getByLabel('New tag').fill('pengantin');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove tag pengantin' })).toBeVisible();

  await page.getByRole('button', { name: 'Record their answer' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByText('No, do not send these').click();
  await sheet.getByText('In person').click();
  await checkQuiet(page);
  await sheet.getByRole('button', { name: 'Record their answer' }).click();
  await expect(page.getByText('Do not send', { exact: true })).toBeVisible();
  await checkQuiet(page);

  // Going back keeps the search.
  await page.getByRole('link', { name: 'All clients' }).click();
  await expect(page.getByLabel('Name or phone number')).toHaveValue(name);
});

test('adds a client who has not booked, and offers whoever already has the number (TBL-081)', async ({ page }) => {
  const name = `Kirana Baru ${stamp()}`;
  const phone = `+62 817 ${String(Date.now()).slice(-8)}`;
  await page.goto('/team/clients');
  await page.getByRole('button', { name: 'New client' }).click();
  const sheet = page.getByRole('dialog', { name: 'New client' });
  await sheet.getByLabel('Phone').fill(phone);
  await sheet.getByLabel('Name').fill(name);
  await checkQuiet(page);
  await sheet.getByRole('button', { name: 'Add a new client' }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  const profile = page.url();

  await page.getByRole('link', { name: 'All clients' }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await checkQuiet(page);
  await page.getByRole('button', { name: 'New client' }).click();
  await sheet.getByLabel('Phone').fill(phone.replace('+62 ', '0'));
  await expect(sheet.getByText('Is it the same person?')).toBeVisible();
  await sheet.getByRole('button', { name }).click();
  await expect(page).toHaveURL(profile);
});

test('merges a reviewed duplicate, says what moved, and leaves relatives on one number apart (TBL-081)', async ({ page }) => {
  const s = stamp();
  const phone = `+62 819 ${String(Date.now()).slice(-8)}`;
  const desk = await person('desk');
  const names = [`Sari Asli ${s}`, `Sari Asl ${s}`, `Ibu Sari ${s}`];
  for (const [i, name] of names.entries()) {
    await desk.post(`${outlet()}/visits`, {
      selections: [{ serviceId: salon().service.cut, optionIds: [], staffId: who.staffId }],
      start: Math.ceil(Date.now() / 900_000) * 900 + 86_400 * (30 + i),
      contact: { name, phone, email: '', preference: 'whatsapp' },
      source: 'reception',
      termsExplained: true,
    });
  }
  await page.goto('/team/clients/duplicates');
  const pair = (a: string, b: string) => page.getByRole('main').getByRole('listitem').filter({ hasText: a }).filter({ hasText: b });
  await expect(pair(names[0] ?? '', names[1] ?? '')).toBeVisible();
  await checkQuiet(page);
  await pair(names[0] ?? '', names[2] ?? '')
    .getByRole('button', { name: 'These are different people' })
    .click();
  await expect(pair(names[0] ?? '', names[2] ?? '')).toHaveCount(0);

  await pair(names[0] ?? '', names[1] ?? '')
    .getByRole('button', { name: 'Review a merge' })
    .click();
  const sheet = page.getByRole('dialog', { name: 'Merge two records' });
  await sheet.getByText(names[0] ?? '', { exact: true }).click();
  await expect(sheet.getByText('1 visit, 1 consent record')).toBeVisible();
  await checkQuiet(page);
  await sheet.getByRole('button', { name: /^Merge into/ }).click();
  await expect(sheet.getByLabel('Why is this the same person?')).toBeFocused();
  await expect(sheet.getByLabel('Why is this the same person?')).toHaveAccessibleDescription(/Fill this in\.$/);
  await sheet.getByLabel('Why is this the same person?').fill('Klien memastikan sendiri di meja resepsionis');
  await sheet.getByRole('button', { name: `Merge into ${names[0]}` }).click();
  await expect(pair(names[0] ?? '', names[1] ?? '')).toHaveCount(0);

  await page.goto('/team/clients');
  await page.getByLabel('Name or phone number').fill(names[0] ?? '');
  await page.getByRole('link', { name: names[0] ?? '' }).click();
  await expect(page.getByRole('heading', { name: 'Merged records' })).toBeVisible();
  await expect(page.getByText(/^Merged on .* by /)).toBeVisible();
  await checkQuiet(page);
});

test('prepares a code with its margin, sends an approved campaign by hand, and honours the opt-out (TBL-083, TBL-084)', async ({ page, browser, baseURL }) => {
  test.slow();
  const s = stamp();
  const v = await finished(who, `Maya Kampanye ${s}`);
  await agree(v.clientId);
  const manager = await person('manager');
  await manager.put(`${outlet()}/clients/${v.clientId}/tags`, { tags: [`uji-${s.toLowerCase()}`] });
  // Tests run at any hour, so the outlet keeps no quiet hours here.
  const settings = await manager.get(`${outlet()}/outreach/settings`);
  const { version, quietTo: _, gapDays, referral, rules } = settings;
  await manager.put(`${outlet()}/outreach/settings`, { version, quietFrom: 0, quietTo: 0, gapDays, referral, rules });

  await page.goto('/team/marketing');
  await page.getByRole('tab', { name: 'Discount codes' }).click();
  await page.getByRole('button', { name: 'New code' }).click();
  let sheet = page.getByRole('dialog');
  await sheet.getByLabel('Code', { exact: true }).fill(`tes${s}`);
  await sheet.getByLabel('Name in Indonesian').fill('Potongan uji');
  await sheet.getByLabel('Name in English').fill('Test discount');
  await sheet.getByLabel('Size of the discount').fill('20');
  await sheet.getByLabel('Total uses').fill('5');
  await sheet.getByLabel('Last day').fill(new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10));
  await expect(sheet.getByRole('row', { name: /Haircut/ })).toContainText('Rp36.000');
  await expect(sheet.getByRole('row', { name: /Haircut/ })).toContainText('Product cost not known');
  await checkQuiet(page);
  await sheet.getByRole('button', { name: 'Save code' }).click();
  await page.getByRole('button', { name: `Switch on code TES${s}` }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Switch on' }).click();
  await expect(page.getByText('Used 0 of 5 times.').first()).toBeVisible();
  await checkQuiet(page);

  await page.getByRole('tab', { name: 'Campaigns' }).click();
  await page.getByRole('button', { name: 'New campaign' }).click();
  sheet = page.getByRole('dialog');
  await sheet.getByLabel('Campaign name').fill(`Uji ${s}`);
  await sheet.getByText('Offer', { exact: true }).click();
  await sheet.getByLabel('Not seen for').fill('');
  await sheet.getByLabel('Tag').selectOption(`uji-${s.toLowerCase()}`);
  await sheet.getByLabel('Message in Indonesian').fill('Ada potongan khusus untuk Anda.');
  await sheet.getByLabel('Message in English').fill('A small thank-you from us.');
  await sheet.getByLabel('Discount code').selectOption({ label: `TES${s}, Test discount` });
  await expect(sheet.getByText('0 in the app, 1 sent by the desk')).toBeVisible();
  await checkQuiet(page);
  await sheet.getByRole('button', { name: 'Save campaign' }).click();
  await page.getByRole('button', { name: `Open Uji ${s}` }).click();
  await page.getByRole('button', { name: 'Approve for 1 client' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await tickUntil(async () => (await manager.get(`${outlet()}/outreach/by-hand`)).items.some((x: { clientId: string }) => x.clientId === v.clientId));

  await page.goto('/team/follow-up');
  await page.getByRole('button', { name: `Read and send the message for Maya Kampanye ${s}` }).click();
  sheet = page.getByRole('dialog');
  const text = await sheet.getByLabel('Message').inputValue();
  expect(text).toContain('Ada potongan khusus');
  expect(text).toMatch(new RegExp(`Kode: TES${s}, sampai \\d+ \\w+ \\d{4}`));
  // The link opens the booking page at this outlet.
  const book = /Pilih jadwal: (\S+)/.exec(text)?.[1] ?? '';
  expect(new URL(book).pathname).toBe('/book');
  expect(new URL(book).searchParams.get('branch')).toBeTruthy();
  await expect(sheet.getByRole('link', { name: 'Open WhatsApp' })).toHaveAttribute('href', /^https:\/\/wa\.me\/62812/);
  await checkQuiet(page);
  await sheet.getByRole('button', { name: 'I sent it' }).click();
  await expect(page.getByRole('button', { name: `Read and send the message for Maya Kampanye ${s}` })).toHaveCount(0);

  // A live code can get more days or more uses, and an ended one is the start of the next.
  await page.goto('/team/marketing');
  await page.getByRole('tab', { name: 'Discount codes' }).click();
  await page.getByRole('button', { name: `Extend code TES${s}` }).click();
  sheet = page.getByRole('dialog');
  await sheet.getByLabel('Total uses').fill('4');
  await expect(sheet.getByText('It cannot be below 5.')).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Extend', exact: true })).toBeDisabled();
  await sheet.getByLabel('Total uses').fill('8');
  await checkQuiet(page);
  await sheet.getByRole('button', { name: 'Extend', exact: true }).click();
  await expect(page.getByText('Used 0 of 8 times.').first()).toBeVisible();
  await page.getByRole('button', { name: `End code TES${s}`, exact: true }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'End code' }).click();
  await page.getByRole('button', { name: `Make a similar code to TES${s}` }).click();
  sheet = page.getByRole('dialog');
  await expect(sheet.getByLabel('Name in English')).toHaveValue('Test discount');
  await expect(sheet.getByLabel('Code', { exact: true })).toHaveValue('');
  await sheet.getByLabel('Code', { exact: true }).fill(`lagi${s}`);
  await sheet.getByLabel('First day').fill(new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10));
  await sheet.getByLabel('Last day').fill(new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10));
  await sheet.getByLabel('All services').click();
  await sheet.getByRole('button', { name: 'Save code' }).click();
  await expect(sheet.getByLabel('All services')).toBeFocused();
  await checkQuiet(page);
  await sheet.getByLabel('Haircut').click();
  await sheet.getByRole('button', { name: 'Save code' }).click();
  await page.getByRole('button', { name: `Switch on code LAGI${s}` }).click();
  await expect(page.getByRole('alertdialog')).toContainText('The till can use it from');
  await page.getByRole('alertdialog').getByRole('button', { name: 'Switch on' }).click();
  const later = page.getByRole('listitem').filter({ hasText: `LAGI${s}` });
  await expect(later.getByText(/^Starts /)).toBeVisible();
  await expect(later).toContainText('Only for Haircut. At most 1 time per client.');
  await checkQuiet(page);

  // A finished campaign can be the start of the next one, without a code that has ended meanwhile.
  await tickUntil(async () =>
    (await manager.get(`${outlet()}/campaigns?shown=50`)).items.some((c: { name: string; state: string }) => c.name === `Uji ${s}` && c.state === 'done'),
  );
  await page.goto('/team/marketing');
  await page.getByRole('button', { name: `Open Uji ${s}` }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Use again for a new campaign' }).click();
  sheet = page.getByRole('dialog');
  await expect(sheet.getByLabel('Message in English')).toHaveValue('A small thank-you from us.');
  await expect(sheet.getByText(`Code TES${s} is no longer active, so it is left out.`)).toBeVisible();
  await checkQuiet(page);
  await sheet.getByLabel('Campaign name').fill(`Uji ${s} lagi`);
  await sheet.getByRole('button', { name: 'Save campaign' }).click();
  await expect(page.getByRole('button', { name: `Open Uji ${s} lagi` })).toBeVisible();
  await page.getByRole('tab', { name: 'Follow-up' }).click();

  // The link in the message works for anyone who holds it, without an account.
  const token = /#stop=([\w.~-]+)/.exec(text)?.[1] ?? '';
  expect(token).not.toBe('');
  const stranger = await browser.newContext({ baseURL: baseURL ?? '' });
  const res = await stranger.request.get('/v1/session');
  const { csrf } = await res.json();
  const off = await stranger.request.post('/v1/opt-out', { data: { token }, headers: { Origin: baseURL ?? '', 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() } });
  expect(off.ok()).toBe(true);
  await stranger.close();
  await page.goto(`/team/clients/${v.clientId}`);
  await expect(page.getByText('Do not send', { exact: true })).toBeVisible();
});

test('hides the words of a review only with a reason, and keeps private feedback private (TBL-085)', async ({ page }) => {
  const s = stamp();
  const low = await finished(who, `Tia Ulasan ${s}`);
  await asGuest(low, 'POST', 'review', { rating: 2, body: `Pelayan bernama X ${s}`, publish: true, displayName: 'Tia' });
  const quiet = await finished(who, `Rina Pribadi ${s}`);
  await asGuest(quiet, 'POST', 'review', { rating: 1, body: `Rahasia ${s}`, publish: false, displayName: '' });
  await page.goto('/team/reviews');
  const item = page.getByRole('listitem').filter({ hasText: `Pelayan bernama X ${s}` });
  await expect(item.getByText('Complaint open')).toBeVisible();
  await item.getByRole('button', { name: 'Hide the words' }).click();
  const sheet = page.getByRole('dialog');
  // What is missing says so, first the reason, then the explanation.
  await sheet.getByRole('button', { name: 'Hide the words' }).click();
  await expect(sheet.getByRole('group', { name: 'Reason' }).getByRole('radio').first()).toBeFocused();
  await expect(sheet.getByText('Choose one.')).toBeVisible();
  await expect(sheet.getByText('Write at least 5 characters.')).toBeVisible();
  await checkQuiet(page);
  await sheet.getByText("Contains someone's personal details").click();
  await sheet.getByLabel('Explanation for the client').fill('Menyebut nama staf');
  await checkQuiet(page);
  await sheet.getByRole('button', { name: 'Hide the words' }).click();
  await expect(item).toHaveCount(0);
  await page.getByRole('tab', { name: /^Hidden/ }).click();
  await expect(page.getByText('Menyebut nama staf').first()).toBeVisible();
  await checkQuiet(page);
  await page.getByRole('tab', { name: /^Private/ }).click();
  const hush = page.getByRole('listitem').filter({ hasText: `Rahasia ${s}` });
  await expect(hush).toBeVisible();
  await expect(hush.getByRole('button', { name: 'Publish review' })).toHaveCount(0);

  await hush.getByRole('button', { name: 'Answer' }).click();
  await expect(sheet.getByText('Only this client reads it.')).toBeVisible();
  await sheet.getByLabel('Your answer').fill('Maaf, kami hubungi Anda hari ini.');
  await checkQuiet(page);
  await sheet.getByRole('button', { name: 'Send answer' }).click();
  await expect(hush.getByText('Maaf, kami hubungi Anda hari ini.')).toBeVisible();
  await expect(hush.getByRole('button', { name: 'Change the answer' })).toBeVisible();
  await checkQuiet(page);
  await hush.getByRole('link', { name: 'Open the complaint' }).click();
  await expect(page.getByRole('link', { name: 'See the review and the answer' })).toBeVisible();
  await expect(page.getByText(/^From the client, /)).toBeVisible();
  await page.goto(`/visit#${quiet.token}`);
  await expect(page.getByText('Maaf, kami hubungi Anda hari ini.')).toBeVisible();
  await checkQuiet(page);
});

test('shows a practitioner their own month with published words only (TBL-051, TBL-085)', async ({ page, browser }) => {
  const s = stamp();
  const v = await finished(who, `Sari Bulan ${s}`);
  await asGuest(v, 'POST', 'review', { rating: 5, body: `Rapi dan ramah ${s}`, publish: true, displayName: 'Sari' });
  await page.goto('/team/reviews');
  const waiting = page.getByRole('listitem').filter({ hasText: `Rapi dan ramah ${s}` });
  await waiting.getByRole('button', { name: 'Publish review' }).click();
  await expect(waiting).toHaveCount(0);
  const own = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  await enter(own, who.api);
  await own.goto('/team/my-month');
  await expect(own.getByRole('heading', { name: 'My month' })).toBeVisible();
  await expect(own.getByRole('definition').first()).toHaveText(/^[1-9]\d*Last month \d+$/);
  const words = own.getByRole('listitem').filter({ hasText: `Rapi dan ramah ${s}` });
  await expect(words.getByRole('img', { name: /5/ })).toBeVisible();
  await expect(words).toContainText('Sari');
  await checkPage(own);
  await own.context().close();
});

test('turns points into credit for a visit that is not paid yet (TBL-082)', async ({ page }) => {
  await storedValue(true);
  const owner = await person('owner');
  if (!(await owner.get('/v1/loyalty')).items.length) await owner.post('/v1/loyalty', { earnPer: 10_000, pointValue: 500, validDays: 365, maxShareBps: 5000 });
  const v = await paid(who, `Indah Poin ${stamp()}`);
  const manager = await person('manager');
  await expect(async () => {
    await tick();
    expect((await manager.get(`${outlet()}/clients/${v.clientId}/points`)).points).toBe(18);
  }).toPass();
  const next = await bookVisit('cut', who.staffId, `Indah Lagi ${stamp()}`);
  const from = await clientOf(next);
  const p = await manager.get(`${outlet()}/merge-preview?from=${from}&into=${v.clientId}`);
  await manager.post(`${outlet()}/merges`, { from, into: v.clientId, fromVersion: p.from.version, intoVersion: p.into.version, reason: 'Orang yang sama' });
  await startVisit(who.api, next);
  await page.goto(`/team/clients/${v.clientId}`);
  await page.getByRole('button', { name: 'Use points' }).click();
  const sheet = page.getByRole('dialog', { name: 'Use points' });
  await sheet.getByLabel('Number of points').fill('10');
  await checkQuiet(page);
  await sheet.getByRole('button', { name: 'Turn into Rp5.000 credit' }).click();
  await expect(sheet.getByText('Rp5.000 credit is ready')).toBeVisible();
  await expect(sheet.getByRole('link', { name: 'Open the bill' })).toHaveAttribute('href', new RegExp(`visit=${next.id}`));
});
