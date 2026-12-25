import { beforeAll, describe, expect, it } from 'vitest';
import { runRetention } from '../src/modules/privacy/retention.ts';
import { openDay } from './care-helpers.ts';
import { account } from './desk-helpers.ts';
import { type Client, now, sql, type World, world } from './helpers.ts';
import { feature, ok, past, system, tick, url } from './insight-helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
});
type Past = { id: string; clientId: string; token: string };
const versionOf = async (id: string) => (await sql('SELECT version FROM clients WHERE id = ?', id))[0].version;
const merge = async (from: string, into: string) =>
  ok(await w.manager.post(url(w, 'merges'), { from, into, fromVersion: await versionOf(from), intoVersion: await versionOf(into), reason: 'Orang yang sama: Kenanga' }));
async function erase(clientId: string): Promise<void> {
  const { id } = ok(await w.manager.post(url(w, `clients/${clientId}/privacy-requests`), { kind: 'deletion', detail: '' }));
  ok(await w.manager.post(url(w, `privacy/requests/${id}/verify`), { how: 'document', version: 1 }));
  ok(await w.manager.post(url(w, `privacy/requests/${id}/complete`), { outcome: '', version: 2 }));
}
const link = (c: Client, v: Past) => c.post('/v1/me/visits/link', { token: v.token });
const template = () =>
  sql(
    "INSERT OR IGNORE INTO form_templates (id, key, number, title_id, title_en, questions, state, created_by) VALUES ('frm_1', 'consult', 1, 'Konsultasi', 'Consultation', '[]', 'published', 'x')",
  );
const intake = (id: string, v: Past, daysAgo: number) =>
  sql(
    "INSERT INTO intakes (id, client_id, visit_id, branch_id, template_id, answers, flagged, submitted_by, submitted_at) VALUES (?, ?, ?, ?, 'frm_1', '{\"pregnant\":\"yes\"}', '[\"pregnant\"]', 'x', ?)",
    id,
    v.clientId,
    v.id,
    w.branch,
    now() - daysAgo * 86_400,
  );

describe('erasure', () => {
  it('reaches a record that was merged twice', async () => {
    const [a, b, c] = [
      await past(w, 20, { name: 'Kenanga Satu', phone: '0813 1111 0001' }),
      await past(w, 21, { name: 'Kenanga Dua', phone: '0813 1111 0002' }),
      await past(w, 22, { name: 'Kenanga Tiga', phone: '0813 1111 0003' }),
    ];
    await merge(a.clientId, b.clientId);
    await merge(b.clientId, c.clientId);
    await erase(c.clientId);
    expect(JSON.stringify([await sql('SELECT * FROM clients'), await sql('SELECT * FROM client_merges')])).not.toMatch(/Kenanga|0813 1111/);
  });

  it('takes the address out of reset codes and free text out of every linked row', async () => {
    const c = await account('Melatiku');
    const v = await past(w, 23, { clientId: c.clientId });
    const visit = { ...v, clientId: c.clientId };
    ok(await w.desk.post(url(w, `clients/${c.clientId}/reset-code`), { verified: true }));
    await template();
    await intake('itk_gone', visit, 1);
    await sql(
      "INSERT INTO visit_changes (id, visit_id, kind, visit_version, title_id, title_en, price_delta, selection, state, proposed_by) VALUES ('chg_1', ?, 'price', 1, 'x', 'x', 0, '{\"type\":\"price\",\"price\":1,\"note\":\"RAHASIA satu\"}', 'declined', 'x')",
      v.id,
    );
    await sql(
      "INSERT INTO care_grants (id, user_id, client_id, branch_id, purpose, granted_by, expires_at) VALUES ('cgr_1', ?, ?, ?, 'RAHASIA dua', 'x', 1)",
      w.manager.userId,
      c.clientId,
      w.branch,
    );
    await sql(
      "INSERT INTO interventions (id, branch_id, visit_id, reason, source, state, note) VALUES ('int_1', ?, ?, 'overrun', 'x', 'resolved', 'RAHASIA tiga')",
      w.branch,
      v.id,
    );
    await sql("INSERT INTO legal_holds (id, client_id, reason, note, actor, released_at, released_by) VALUES ('hld_1', ?, 'dispute', 'RAHASIA empat', 'x', 1, 'x')", c.clientId);
    await sql(
      "INSERT INTO reviews (id, visit_id, branch_id, client_id, rating, body, private, display_name) VALUES ('rev_1', ?, ?, ?, 5, 'RAHASIA lima', 0, 'Mel')",
      v.id,
      w.branch,
      c.clientId,
    );
    await sql("INSERT INTO review_decisions (id, review_id, state, reason, note, actor) VALUES ('rvd_1', 'rev_1', 'hidden', 'personal_data', 'RAHASIA enam', 'x')");
    const { id } = ok(await w.manager.post(url(w, `clients/${c.clientId}/privacy-requests`), { kind: 'correction', detail: 'RAHASIA tujuh' }));
    ok(await w.manager.post(url(w, `privacy/requests/${id}/decline`), { reason: 'RAHASIA delapan', version: 1 }));
    await erase(c.clientId);
    const tables = ['invites', 'visit_changes', 'care_grants', 'interventions', 'legal_holds', 'reviews', 'review_decisions', 'privacy_requests', 'users'];
    const left = JSON.stringify(await Promise.all(tables.map((t) => sql(`SELECT * FROM ${t}`))));
    expect(left).not.toMatch(/RAHASIA/);
    expect(left).not.toMatch(/melatiku/i);
    // Which question drew attention says as much as the answer.
    expect(await sql("SELECT answers, flagged FROM intakes WHERE id = 'itk_gone'")).toEqual([{ answers: '{}', flagged: '[]' }]);
  });

  it('ends a desk code that would still hand the visits to an account', async () => {
    const v = await past(w, 24, { name: 'Anggrek' });
    const { code } = ok(await w.desk.post(url(w, `clients/${v.clientId}/link-code`), { verified: true }));
    await erase(v.clientId);
    const c = await account('Pendatang');
    expect((await c.post('/v1/me/visits/link', { code })).body.code).toBe('code_invalid');
  });
});

describe('visits added to an account', () => {
  it('take an open legal hold along', async () => {
    const v = await past(w, 30, { name: 'Tertahan' });
    ok(await w.manager.post(url(w, `clients/${v.clientId}/legal-holds`), { reason: 'authority', note: 'Diminta resmi' }));
    const c = await account('Penahan');
    ok(await link(c, v));
    const { id } = ok(await c.post('/v1/me/privacy/requests', { kind: 'deletion', detail: '' }));
    ok(await w.manager.post(url(w, `privacy/requests/${id}/verify`), { how: 'signed_in', version: 1 }));
    expect((await w.manager.post(url(w, `privacy/requests/${id}/complete`), { outcome: '', version: 2 })).body.code).toBe('legal_hold');
  });

  it('do not turn an opt-out back into a yes', async () => {
    const v = await past(w, 31, { name: 'Berhenti' });
    const t = now();
    const said = (id: string, visitId: string | null, granted: number, at: number) =>
      sql(
        "INSERT INTO consents (id, client_id, visit_id, purpose, granted, document, actor, origin_client_id, at) VALUES (?, ?, ?, 'marketing', ?, 'x', 'x', ?, ?)",
        id,
        v.clientId,
        visitId,
        granted,
        v.clientId,
        at,
      );
    await said('con_yes', v.id, 1, t - 200);
    await said('con_no', null, 0, t - 100);
    const c = await account('Pelanggan');
    ok(await link(c, v));
    expect(ok(await c.get('/v1/me/privacy')).choices.find((x: any) => x.purpose === 'marketing').granted).toBe(false);
  });
});

describe('retention', () => {
  it('leaves answers of a visit that is still to come, and forgets which ones drew attention', async () => {
    await template();
    const [old, next] = [await past(w, 60, { name: 'Lama' }), await past(w, 59, { name: 'Nanti' })];
    await intake('itk_old', old, 50);
    await intake('itk_next', next, 50);
    await sql(
      "INSERT INTO visits (id, branch_id, code, client_id, source, state, starts, ends, hold_expires, holder, quote_total, price_state, quote_max, created_by) VALUES ('vis_next', ?, 'NEXTONE', ?, 'online', 'confirmed', ?, ?, 1, 'g', 1, 'agreed', 1, 'g')",
      w.branch,
      next.clientId,
      now() + 86_400,
      now() + 90_000,
    );
    await sql("UPDATE intakes SET visit_id = 'vis_next' WHERE id = 'itk_next'");
    ok(await w.owner.put('/v1/privacy/retention', { subject: 'intakes', days: 30 }));
    await runRetention(system());
    expect(await sql("SELECT id, answers, flagged FROM intakes WHERE id IN ('itk_old','itk_next') ORDER BY id")).toEqual([
      { id: 'itk_next', answers: '{"pregnant":"yes"}', flagged: '["pregnant"]' },
      { id: 'itk_old', answers: '{}', flagged: '[]' },
    ]);
  });

  it('keeps a photo when the visit belongs to someone on hold', async () => {
    const v = await past(w, 61, { name: 'Foto' });
    const other = await past(w, 62, { name: 'Akun' });
    await sql(
      "INSERT INTO photos (id, branch_id, client_id, visit_id, kind, storage_key, content_type, bytes, created_by, created_at) VALUES ('pho_held', ?, ?, ?, 'before', 'vault/held', 'image/jpeg', 1, 'x', ?)",
      w.branch,
      v.clientId,
      v.id,
      now() - 60 * 86_400,
    );
    await sql('UPDATE visits SET client_id = ? WHERE id = ?', other.clientId, v.id);
    ok(await w.manager.post(url(w, `clients/${other.clientId}/legal-holds`), { reason: 'dispute', note: 'Sengketa hasil' }));
    ok(await w.owner.put('/v1/privacy/retention', { subject: 'photos', days: 30 }));
    await runRetention(system());
    expect(await sql("SELECT state FROM photos WHERE id = 'pho_held'")).toEqual([{ state: 'private' }]);
  });

  it('forgets old invitations and guests who left the queue, and keeps the open ones', async () => {
    const old = now() - 60 * 86_400;
    for (const [id, expires, used] of [
      ['inv_old', old, old],
      ['inv_open', now() + 3600, null],
    ] as const)
      await sql(
        "INSERT INTO invites (id, token_hash, kind, handle, expires_at, used_at, created_by) VALUES (?, ?, 'staff', ?, ?, ?, 'x')",
        id,
        id,
        `${id}@example.test`,
        expires,
        used,
      );
    for (const [id, number, visit] of [
      ['tik_left', 901, null],
      ['tik_visit', 902, (await sql('SELECT id FROM visits LIMIT 1'))[0].id],
    ] as const)
      await sql(
        "INSERT INTO queue_tickets (id, branch_id, date, number, visit_id, name, state, created_at) VALUES (?, ?, '2020-01-01', ?, ?, 'Tamu', 'left', ?)",
        id,
        w.branch,
        number,
        visit,
        old,
      );
    for (const subject of ['invites', 'queue_tickets']) ok(await w.owner.put('/v1/privacy/retention', { subject, days: 30 }));
    await runRetention(system());
    expect(await sql("SELECT id FROM invites WHERE id IN ('inv_old','inv_open')")).toEqual([{ id: 'inv_open' }]);
    expect(await sql("SELECT id FROM queue_tickets WHERE id IN ('tik_left','tik_visit')")).toEqual([{ id: 'tik_visit' }]);
  });

  it('a hold also keeps the everyday notes of the desk', async () => {
    const v = await past(w, 63, { name: 'Catatan' });
    const n = ok(await w.desk.post(url(w, `clients/${v.clientId}/notes`), { body: 'Marah di kasir' }));
    const hold = ok(await w.manager.post(url(w, `clients/${v.clientId}/legal-holds`), { reason: 'dispute', note: 'Sengketa' }));
    expect((await w.desk.del(url(w, `client-notes/${n.id}`))).body.code).toBe('legal_hold');
    ok(await w.manager.post(url(w, `legal-holds/${hold.id}/release`)));
    ok(await w.desk.del(url(w, `client-notes/${n.id}`)));
  });
});

describe('messages and referrals', () => {
  it('a client who chose no contact after a message was queued is not on the list to call', async () => {
    const v = await past(w, 70, { name: 'Sunyi' });
    await feature(w, 'marketing');
    await sql("INSERT INTO followup_rules (branch_id, kind, enabled, days, message_id, message_en) VALUES (?, 'checkin', 1, 0, 'x', 'x')", w.branch);
    await sql(
      "INSERT INTO consents (id, client_id, purpose, granted, document, actor, origin_client_id, at) VALUES ('con_ok', ?, 'marketing', 1, 'x', 'x', ?, ?)",
      v.clientId,
      v.clientId,
      now() - 10,
    );
    await sql(
      "INSERT INTO outreach (id, branch_id, client_id, kind, visit_id, dedupe, due_at, state, ready_at) VALUES ('otr_1', ?, ?, 'checkin', ?, 'd1', 1, 'ready', 1)",
      w.branch,
      v.clientId,
      v.id,
    );
    const list = async () => ok(await w.desk.get(url(w, 'outreach/by-hand'))).items.map((i: any) => i.id);
    expect(await list()).toEqual(['otr_1']);
    await sql("UPDATE clients SET contact = 'none' WHERE id = ?", v.clientId);
    expect(await list()).toEqual([]);
  });

  it('the referral page does not tell whether a phone number belongs to a client', async () => {
    await feature(w, 'stored_value');
    await past(w, 71, { name: 'Dikenal', phone: '0815 7777 0001' });
    const s = ok(await w.manager.get(url(w, 'outreach/settings')));
    ok(
      await w.manager.put(url(w, 'outreach/settings'), {
        version: s.version,
        quietFrom: 0,
        quietTo: 0,
        gapDays: 1,
        referral: { reward: 25_000, minSale: 0, perYear: 5 },
        rules: [],
      }),
    );
    const c = await account('Penebak');
    await sql("UPDATE visits SET client_id = ? WHERE id = 'vis_next'", c.clientId);
    const seen = async (phone: string) => {
      await sql('UPDATE clients SET phone = ? WHERE id = ?', phone, c.clientId);
      return ok(await c.get('/v1/visits/vis_next/referral'));
    };
    expect(await seen('0815 7777 0001')).toEqual(await seen('0815 7777 9999'));
  });
});

it('jobs still run after all of this', async () => {
  await tick();
});
