import { beforeAll, expect, it } from 'vitest';
import { openDay } from './care-helpers.ts';
import { day, sql, type World, world } from './helpers.ts';
import { ok, url } from './insight-helpers.ts';

let w: World;
let n = 0;
const sold = async (branch: string, date: string, amount: number, account = '4000') => {
  const j = `jrn-side-${++n}`;
  const [debit, credit] = account === '4000' ? ['1000', account] : [account, '1000'];
  await sql("INSERT INTO journals (id, branch_id, date, source_type, source_id, posted, created_by) VALUES (?, ?, ?, 'manual', ?, 0, 'test')", j, branch, date, j);
  await sql('INSERT INTO entries (journal_id, seq, account, debit, credit) VALUES (?, 1, ?, ?, 0), (?, 2, ?, 0, ?)', j, debit, amount, j, credit, amount);
  await sql('UPDATE journals SET posted = 1 WHERE id = ?', j);
};
const report = async (c = w.owner, from = day(-6), to = day(0)) => ok(await c.get(`/v1/reports/outlets?from=${from}&to=${to}`)).outlets;
beforeAll(async () => {
  openDay();
  w = await world();
  await sold(w.branch, day(0), 500_000);
  await sold(w.branch, day(0), 100_000, '6000');
  await sold(w.branch, day(-6), 200_000);
  await sold(w.branch, day(-7), 300_000);
  await sold(w.branch, day(-13), 50_000);
  await sold(w.branch, day(-14), 9_000_000);
  await sold(w.other, day(-1), 40_000);
});

it('puts the outlets side by side for the same dates, and agrees with the overview of each', async () => {
  const [kemang, ubud] = await report();
  expect(kemang).toEqual({ id: w.branch, name: 'Kemang', open: true, net: 700_000, before: 350_000, visits: 0, result: 600_000 });
  expect(ubud).toMatchObject({ id: w.other, net: 40_000, before: 0, result: 40_000 });
  for (const o of [kemang, ubud]) {
    const seen = ok(await w.owner.get(url(w, `reports/overview?from=${day(-6)}&to=${day(0)}`, o.id)));
    expect([seen.current.net, seen.previous.net, seen.current.costs.result]).toEqual([o.net, o.before, o.result]);
  }
});

it('shows only the outlets a person may see, without the result when margins are not theirs', async () => {
  expect(await report(w.manager)).toEqual([expect.objectContaining({ id: w.branch, result: null })]);
  for (const c of [w.desk, w.mira]) expect((await c.get(`/v1/reports/outlets?from=${day(-6)}&to=${day(0)}`)).status).toBe(403);
  expect((await w.owner.get(`/v1/reports/outlets?from=${day(0)}&to=${day(-6)}`)).status).toBe(422);
});

it('leaves out an outlet in preparation, and a closed one once it has no figures', async () => {
  ok(await w.owner.post('/v1/branches', { name: 'Belum buka', slug: 'belum-buka', timeZone: 'Asia/Jakarta' }));
  await sql("UPDATE branches SET status = 'closed' WHERE id = ?", w.other);
  expect((await report()).map((o: any) => [o.name, o.open])).toEqual([
    ['Kemang', true],
    ['Ubud', false],
  ]);
  expect((await report(w.owner, day(-40), day(-30))).map((o: any) => o.name)).toEqual(['Kemang']);
});
