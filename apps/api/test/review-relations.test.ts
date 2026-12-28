import { beforeAll, describe, expect, it } from 'vitest';
import { sendDue } from '../src/modules/crm/outreach.ts';
import { exportOf } from '../src/modules/privacy/export.ts';
import { runRetention } from '../src/modules/privacy/retention.ts';
import { openDay } from './care-helpers.ts';
import { account } from './desk-helpers.ts';
import { openDrawer } from './finance-helpers.ts';
import { at, bookDesk, now, pick, sql, type World, world } from './helpers.ts';
import { feature, ok, past, system, url } from './insight-helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
  await openDrawer(w);
  await feature(w, 'marketing');
  await sql(
    "INSERT INTO followup_rules (branch_id, kind, enabled, days, message_id, message_en) VALUES (?, 'birthday', 1, 0, 'Selamat', 'Happy'), (?, 'checkin', 1, 0, 'Apa kabar', 'Hello')",
    w.branch,
    w.branch,
  );
});
const agree = async (clientId: string) => ok(await w.desk.post(url(w, `clients/${clientId}/marketing`), { granted: true, how: 'in_person' }));
let n = 0;
const message = async (clientId: string, o: { kind?: string; state?: string; campaign?: string; due?: number } = {}) => {
  const id = `otr_rev${++n}`;
  await sql(
    'INSERT INTO outreach (id, branch_id, client_id, kind, campaign_id, dedupe, due_at, state, ready_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id,
    w.branch,
    clientId,
    o.kind ?? 'checkin',
    o.campaign ?? null,
    id,
    o.due ?? now() - 10,
    o.state ?? 'waiting',
    o.state === 'ready' ? now() - 10 : null,
    now(),
  );
  return id;
};
const campaign = async (id: string, kind = 'offer') =>
  sql(
    "INSERT INTO campaigns (id, branch_id, kind, name, message_id, message_en, segment, state, created_by, send_at) VALUES (?, ?, ?, 'x', 'Pesan', 'Message', '{}', 'done', 'x', 1)",
    id,
    w.branch,
    kind,
  );
const complain = (visit: { id: string; clientId: string }) =>
  sql(
    "INSERT INTO cases (id, visit_id, branch_id, client_id, summary, state, created_by) VALUES (?, ?, ?, ?, 'x', 'open', 'x')",
    `cas_${visit.id}`,
    visit.id,
    w.branch,
    visit.clientId,
  );

describe('messages the desk passes on by hand', () => {
  const list = async () => (ok(await w.desk.get(url(w, 'outreach/by-hand'))).items as { id: string }[]).map((i) => i.id);

  it('leave the list when a complaint opens, the client books, or the rule or marketing is switched off', async () => {
    const [angry, back, fine] = [await past(w, 20, { name: 'Satu' }), await past(w, 21, { name: 'Dua' }), await past(w, 22, { name: 'Tiga' })];
    for (const c of [angry, back, fine]) await agree(c.clientId);
    await campaign('cmp_rebook', 'rebooking');
    const a = await message(angry.clientId, { state: 'ready' });
    const b = await message(back.clientId, { state: 'ready', kind: 'campaign', campaign: 'cmp_rebook' });
    const c = await message(fine.clientId, { state: 'ready' });
    expect((await list()).sort()).toEqual([a, b, c].sort());
    await complain(angry);
    ok(await bookDesk(w, at(9, '10:00'), [pick(w.service.cut, w.staff.rani)], { clientId: back.clientId, contact: undefined }));
    expect(await list()).toEqual([c]);
    const waiting = async () => ok(await w.owner.get(url(w, 'reports/attention'))).items.find((i: any) => i.kind === 'messages')?.n ?? 0;
    expect(await waiting()).toBe(1);
    await sql("UPDATE followup_rules SET enabled = 0 WHERE kind = 'checkin'");
    expect(await list()).toEqual([]);
    await sql("UPDATE followup_rules SET enabled = 1 WHERE kind = 'checkin'");
    await feature(w, 'marketing', false);
    expect(await list()).toEqual([]);
    expect(await waiting()).toBe(0);
    await feature(w, 'marketing');
    expect(await list()).toEqual([c]);
    await sql("UPDATE outreach SET state = 'stopped', reason = 'skipped', ready_at = NULL");
  });
});

describe('a campaign', () => {
  it('promises only what the sending rules allow', async () => {
    const c = await past(w, 15, { name: 'Baru Saja' });
    const d = await past(w, 15, { name: 'Mengeluh' });
    for (const x of [c, d]) await agree(x.clientId);
    const segment = { seenWithin: null, notSeenFor: null, minVisits: 1, serviceId: null, tag: 'uji' };
    for (const x of [c, d]) ok(await w.desk.put(url(w, `clients/${x.clientId}/tags`), { tags: ['uji'] }));
    const audience = async () => ok(await w.manager.ask(url(w, 'campaigns/audience'), { kind: 'offer', segment, minGapDays: 1 }));
    expect(await audience()).toMatchObject({ matching: 2, recent: 0, willReceive: 2 });
    // Five days ago is past the gap of the campaign, but inside the 14 days the outlet keeps between messages.
    await sql("UPDATE outreach SET state = 'sent', sent_at = ? WHERE id = ?", now() - 5 * 86_400, await message(c.clientId));
    await complain(d);
    expect(await audience()).toMatchObject({ matching: 2, recent: 1, complaint: 1, willReceive: 0 });
  });

  it('with many receivers does not hold back greetings and check-ins', async () => {
    await sql("UPDATE outreach SET state = 'stopped', reason = 'skipped', sent_at = NULL, ready_at = NULL");
    await campaign('cmp_big');
    await sql("UPDATE campaigns SET state = 'sending' WHERE id = 'cmp_big'");
    const many = (await sql('SELECT id FROM clients LIMIT 1'))[0].id;
    for (let i = 0; i < 25; i++) await message(many, { kind: 'campaign', campaign: 'cmp_big', due: now() - 1000 });
    const c = await past(w, 3, { name: 'Ulang Tahun' });
    await agree(c.clientId);
    const greeting = await message(c.clientId, { kind: 'birthday', due: now() - 5 });
    await sendDue(system());
    expect(await sql('SELECT state FROM outreach WHERE id = ?', greeting)).toEqual([{ state: 'ready' }]);
  });
});

describe('turning optional messages off in the profile', () => {
  it('drops what was waiting, so a later yes does not bring it back', async () => {
    const c = await account('Matikan');
    const save = async (marketing: boolean) => {
      const p = ok(await c.get('/v1/me/profile'));
      ok(await c.put('/v1/me/profile', { name: p.name, phone: p.phone, locale: p.locale, contact: p.contact, marketing, version: p.version }));
    };
    await save(true);
    const id = await message(c.clientId, { due: now() + 86_400 });
    await save(false);
    await save(true);
    expect(await sql('SELECT state, reason FROM outreach WHERE id = ?', id)).toEqual([{ state: 'stopped', reason: 'opted_out' }]);
  });
});

describe('a client profile', () => {
  it('counts every finished visit, not only the ones it lists', async () => {
    const c = await past(w, 40, { name: 'Setia' });
    const cols = (await sql("SELECT name FROM pragma_table_info('visits')")).map((r) => r.name).filter((x) => !['id', 'code', 'client_id', 'state', 'starts'].includes(x));
    await sql(
      `INSERT INTO visits (id, code, client_id, state, starts, ${cols.join(', ')})
       WITH RECURSIVE k(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM k WHERE i < 60)
       SELECT 'vis_many' || k.i, 'M' || k.i, client_id, CASE WHEN k.i > 58 THEN 'no_show' ELSE 'completed' END, starts - k.i * 7200, ${cols.join(', ')} FROM visits, k WHERE id = ?`,
      c.id,
    );
    const p = ok(await w.desk.get(url(w, `clients/${c.clientId}`)));
    expect(p.visits).toHaveLength(50);
    expect([p.completed, p.missed]).toEqual([59, 2]);
  });
});

describe('a legal hold', () => {
  it('keeps notices and unused reservations as well', async () => {
    const [held, free] = [await past(w, 50, { name: 'Ditahan' }), await past(w, 51, { name: 'Bebas' })];
    await sql("INSERT INTO legal_holds (id, client_id, reason, note, actor) VALUES ('hld_rev', ?, 'dispute', 'x', 'x')", held.clientId);
    for (const [i, c] of [held, free].entries()) {
      await sql(
        "INSERT INTO notifications (id, event_id, audience, client_id, branch_id, kind, params, created_at) VALUES (?, ?, 'client', ?, ?, 'outreach', '{}', 1)",
        `ntc_r${i}`,
        `e${i}`,
        c.clientId,
        w.branch,
      );
      await sql(
        "INSERT INTO visits (id, branch_id, client_id, code, source, state, starts, ends, hold_expires, holder, quote_total, price_state, quote_max, created_by, created_at) VALUES (?, ?, ?, ?, 'online', 'expired', 1, 2, 1, 'g', 1, 'agreed', 1, 'g', 1)",
        `vis_unused${i}`,
        w.branch,
        c.clientId,
        `UNUSED${i}`,
      );
    }
    await sql("INSERT OR REPLACE INTO retention_rules (subject, days, updated_by) VALUES ('notifications', 30, 'x'), ('expired_holds', 30, 'x')");
    await runRetention(system());
    expect(await sql("SELECT id FROM notifications WHERE id LIKE 'ntc_r%'")).toEqual([{ id: 'ntc_r0' }]);
    expect(await sql("SELECT id FROM visits WHERE id LIKE 'vis_unused%'")).toEqual([{ id: 'vis_unused0' }]);
  });
});

describe('the data a client can take along', () => {
  it('has the merged record, deposits, refunds, passed-on messages and invitations in it', async () => {
    const from = await past(w, 60, { name: 'Nama Lama', phone: '0817 1111 2222' });
    const into = await past(w, 61, { name: 'Nama Baru', phone: '0817 3333 4444' });
    const friend = await past(w, 62, { name: 'Teman Rahasia' });
    await w.desk.get(url(w, `clients/${from.clientId}`));
    const p = ok(await w.manager.get(url(w, `merge-preview?from=${from.clientId}&into=${into.clientId}`)));
    ok(await w.manager.post(url(w, 'merges'), { from: from.clientId, into: into.clientId, fromVersion: p.from.version, intoVersion: p.into.version, reason: 'Sama' }));
    await sql(
      "INSERT INTO tenders (id, branch_id, purpose, visit_id, method, amount, state, created_by, verified_at) VALUES ('tnd_dep', ?, 'deposit', ?, 'cash', 50000, 'verified', 'x', 5)",
      w.branch,
      into.id,
    );
    await sql(
      "INSERT INTO refunds (id, branch_id, tender_id, number, amount, reason, state, business_date, approved_by, created_by, settled_at) VALUES ('rfd_dep', ?, 'tnd_dep', 'R-1', 20000, 'Rahasia tim', 'succeeded', '2026-01-02', 'a', 'b', 6)",
      w.branch,
    );
    await agree(into.clientId);
    const sent = await message(into.clientId);
    await sql("UPDATE outreach SET state = 'sent', sent_at = 7, sent_by = 'staff:x' WHERE id = ?", sent);
    await sql("INSERT INTO referrals (id, referrer_id, referred_id, branch_id) VALUES ('ref_rev', ?, ?, ?)", into.clientId, friend.clientId, w.branch);
    const data: any = await exportOf(system(), into.clientId);
    expect(data.client.earlier_records).toEqual([expect.objectContaining({ name: 'Nama Lama', phone: '0817 1111 2222' })]);
    const visit = data.visits.find((v: any) => v.deposits.length);
    expect(visit.deposits).toEqual([{ method: 'cash', amount: 50_000, at: 5 }]);
    expect(visit.refunds).toEqual([{ number: 'R-1', amount: 20_000, date: '2026-01-02' }]);
    expect(data.messages).toContainEqual({ kind: 'checkin', created_at: 7, read_at: null });
    expect(data.referrals).toEqual([expect.objectContaining({ role: 'inviter', state: 'pending' })]);
    expect(data.openedByStaff.map((x: any) => x.action)).toContain('client.view');
    expect(JSON.stringify(data)).not.toMatch(/Teman Rahasia|Rahasia tim/);
  });
});

describe('erasing a client', () => {
  it('closes their other requests and forgets why a visit was moved', async () => {
    const v = await past(w, 70, { name: 'Pergi' });
    await sql(
      "INSERT INTO visit_events (visit_id, at, actor, kind, detail) VALUES (?, 1, 'x', 'moved', ?)",
      v.id,
      JSON.stringify({ fromStarts: 1, toStarts: 2, reason: 'RAHASIA sakit' }),
    );
    await sql("INSERT INTO visit_events (visit_id, at, actor, kind, detail) VALUES (?, 1, 'x', 'cancelled', ?)", v.id, JSON.stringify({ reason: 'client', fee: 0 }));
    const ask = async (kind: string) => ok(await w.manager.post(url(w, `clients/${v.clientId}/privacy-requests`), { kind, detail: 'Tolong' })).id as string;
    const other = await ask('correction');
    const gone = await ask('deletion');
    ok(await w.manager.post(url(w, `privacy/requests/${gone}/verify`), { how: 'document', version: 1 }));
    ok(await w.manager.post(url(w, `privacy/requests/${gone}/complete`), { outcome: '', version: 2 }));
    expect(await sql('SELECT state, done_at IS NOT NULL AS closed FROM privacy_requests WHERE id = ?', other)).toEqual([{ state: 'declined', closed: 1 }]);
    expect(await sql('SELECT state FROM privacy_requests WHERE id = ?', gone)).toEqual([{ state: 'done' }]);
    const events = JSON.stringify(await sql('SELECT detail FROM visit_events WHERE visit_id = ?', v.id));
    expect(events).not.toMatch(/RAHASIA/);
    expect(events).toContain('client');
  });
});
