import { beforeAll, expect, it } from 'vitest';
import { nextDay, ok, openDay, pass } from './care-helpers.ts';
import { at, type Client, contact, day, guest, now, pick, type Reply, sql, type World, world } from './helpers.ts';

const SEED = 20261224;
const ROUNDS = 80;
const AT_ONCE = 8;

/** Mulberry32: small, and the same on every machine. */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
  await nextDay();
  // Mira also works in the other outlet, half an hour away, so travel counts as well.
  await sql('UPDATE org SET travel_minutes = 30');
  await sql('INSERT INTO assignments (resource_id, branch_id, active) VALUES (?, ?, 1)', w.staff.mira, w.other);
  for (const s of [w.service.cut, w.service.colour])
    await sql(
      "INSERT INTO staff_skills (id, staff_id, service_id, branch_id, valid_from, verified_by) VALUES (?, ?, ?, ?, '2024-01-01', 'test')",
      `skl_${s}`,
      w.staff.mira,
      s,
      w.other,
    );
  for (let d = 0; d < 7; d++)
    await sql(
      "INSERT INTO roster_rules (id, staff_id, branch_id, weekday, kind, starts, ends, valid_from) VALUES (?, ?, ?, ?, 'work', 540, 1080, '2024-01-01')",
      `ros_${d}`,
      w.staff.mira,
      w.other,
      d,
    );
  for (const n of [1, 2]) ok(await w.owner.post(`/v1/branches/${w.other}/units`, { kind: 'chair', name: `Ubud ${n}` }));
  ok(await w.owner.post(`/v1/branches/${w.other}/units`, { kind: 'basin', name: 'Ubud' }));
});

const LIVE = "(v.state IN ('confirmed','arrived','in_service') OR (v.state = 'held' AND v.hold_expires > unixepoch()))";
/** Every rule the calendar must keep, asked of the database itself. Each list must be empty. */
async function broken() {
  return {
    overlaps: await sql(`SELECT a.id, b.id AS other, a.resource_id FROM claims a JOIN visits v ON v.id = a.visit_id AND ${LIVE}
      JOIN claims b ON b.resource_id = a.resource_id AND b.id > a.id JOIN visits u ON u.id = b.visit_id AND ${LIVE.replaceAll('v.', 'u.')}
      WHERE a.starts < b.ends + CASE WHEN a.branch_id = b.branch_id THEN 0 ELSE 1800 END AND b.starts < a.ends + CASE WHEN a.branch_id = b.branch_id THEN 0 ELSE 1800 END`),
    lost: await sql(`SELECT c.id FROM claims c LEFT JOIN visits v ON v.id = c.visit_id LEFT JOIN visit_items i ON i.id = c.item_id AND i.visit_id = c.visit_id
      WHERE v.id IS NULL OR i.id IS NULL OR v.branch_id <> c.branch_id OR c.starts < i.starts OR c.starts > i.ends OR c.ends <= c.starts`),
    // A person is reserved only for work that is theirs. After a hand-off in service, time already worked stays with whoever did it.
    stranger:
      await sql(`SELECT c.id FROM claims c JOIN visits v ON v.id = c.visit_id AND ${LIVE} JOIN visit_items i ON i.id = c.item_id JOIN resources r ON r.id = c.resource_id AND r.kind = 'person'
      WHERE c.resource_id <> i.staff_id AND (v.state <> 'in_service' OR c.ends > (SELECT MAX(at) FROM stage_handoffs h WHERE h.item_id = i.id))`),
    uncovered: await sql(`SELECT i.id FROM visit_items i JOIN visits v ON v.id = i.visit_id AND ${LIVE}
      WHERE NOT EXISTS (SELECT 1 FROM claims c WHERE c.item_id = i.id AND c.resource_id = i.staff_id AND c.ends = i.ends)
        OR NOT EXISTS (SELECT 1 FROM claims c JOIN resources r ON r.id = c.resource_id AND r.kind = 'chair' WHERE c.item_id = i.id AND c.starts = i.starts)`),
    length: await sql(
      `SELECT v.id FROM visits v WHERE ${LIVE} AND (v.starts <> (SELECT MIN(starts) FROM visit_items WHERE visit_id = v.id) OR v.ends <> (SELECT MAX(ends) FROM visit_items WHERE visit_id = v.id))`,
    ),
  };
}

it('keeps the calendar whole while visits are booked, moved, handed over, extended, cancelled and started at once', async () => {
  const next = random(SEED);
  const int = (n: number) => Math.floor(next() * n);
  const of = <T>(list: readonly T[]): T => list[int(list.length)] as T;
  const team = [w.staff.rani, w.staff.mira, null];
  const people: Client[] = await Promise.all(Array.from({ length: 6 }, guest));
  const done: Record<string, number> = {};
  const refused = new Set<string>();
  const slot = () => (int(3) ? at(1, '09:00') + int(33) * 900 : now() - (now() % 900) + (1 + int(28)) * 900);
  const wish = () => Array.from({ length: 1 + int(2) }, () => pick(int(3) ? w.service.cut : w.service.colour, of(team)));

  const acts: Record<string, (v: any) => Promise<Reply | null>> = {
    book: () => {
      const branch = int(4) ? w.branch : w.other;
      const list = branch === w.branch ? wish() : [pick(w.service.cut, w.staff.mira)];
      return (branch === w.branch ? w.desk : w.owner).post(`/v1/branches/${branch}/visits`, {
        selections: list,
        start: slot(),
        contact: contact('Tamu'),
        source: 'reception',
        termsExplained: true,
      });
    },
    online: async () => {
      const c = of(people);
      const list = wish();
      const start = at(1, '09:00') + int(33) * 900;
      const drop = int(4) === 0;
      const q = await c.ask('/v1/availability', { branchId: w.branch, selections: list, date: day(1) });
      if (q.status !== 200) return q;
      const h = await c.post('/v1/holds', { branchId: w.branch, quoteId: q.body.quote.id, offerId: `at_${start}` });
      if (h.status !== 201) return h;
      if (drop) return c.post(`/v1/holds/${h.body.holdId}/release`);
      return c.post('/v1/bookings', { holdId: h.body.holdId, contact: contact(), policyId: q.body.quote.policyId, acceptTotal: q.body.quote.total });
    },
    move: (v) =>
      w.owner.post(`/v1/branches/${v.branch_id}/visits/${v.id}/move`, {
        start: slot(),
        version: v.version,
        reason: 'Uji',
        ...(int(2) ? { staffIds: v.staff.map(() => of(team)) } : {}),
      }),
    cancel: (v) => w.owner.post(`/v1/branches/${v.branch_id}/visits/${v.id}/close`, { reason: 'client', version: v.version }),
    handoff: (v) =>
      w.owner.post(`/v1/branches/${v.branch_id}/care/visits/${v.id}/handoff`, {
        itemId: v.item,
        fromStaffId: v.staff[0],
        toStaffId: v.staff[0] === w.staff.rani ? w.staff.mira : w.staff.rani,
      }),
    extend: (v) => w.owner.post(`/v1/branches/${v.branch_id}/care/visits/${v.id}/extend`, { minutes: 5 + 5 * int(4), version: v.version }),
    start: async (v) => {
      const c = v.staff[0] === w.staff.rani ? w.rani : w.mira;
      await w.desk.post(`/v1/branches/${v.branch_id}/visits/${v.id}/arrive`, { verified: 'known' });
      return c.post(`/v1/branches/${v.branch_id}/care/visits/${v.id}/start`, { version: v.version + (v.state === 'confirmed' ? 1 : 0) });
    },
  };
  const names = ['book', 'book', 'book', 'online', 'online', 'move', 'cancel', 'handoff', 'extend', 'start', 'start'];

  for (let round = 0; round < ROUNDS; round++) {
    const visits = (
      await sql(`SELECT v.id, v.branch_id, v.state, v.version, v.starts, (SELECT json_group_array(staff_id) FROM (SELECT staff_id FROM visit_items WHERE visit_id = v.id ORDER BY seq)) AS staff,
        (SELECT id FROM visit_items WHERE visit_id = v.id ORDER BY seq LIMIT 1) AS item FROM visits v WHERE v.state IN ('confirmed','arrived','in_service') ORDER BY v.rowid`)
    ).map((v) => ({ ...v, staff: JSON.parse(v.staff) }));
    // Several changes often hit the same visit, because that is where two people get in each other's way.
    const hot = visits.length ? [of(visits), of(visits)] : [];
    const today = visits.filter((v) => v.branch_id === w.branch && v.starts < at(1, '00:00') && v.state !== 'in_service');
    const running = visits.filter((v) => v.state === 'in_service');
    const work = Array.from({ length: AT_ONCE }, () => {
      const name = of(names);
      const list = name === 'start' ? today : name === 'extend' ? running : name === 'handoff' && running.length && int(2) ? running : int(2) ? hot : visits;
      return { name, visit: list.length ? of(list) : null };
    }).filter((x) => x.visit || x.name === 'book' || x.name === 'online');
    // Two people at one visit in the same moment: a hand-off next to a move or to more time.
    const pair = visits.length ? of(running.length && int(2) ? running : visits) : null;
    if (pair) work.push(...(int(2) ? [0, 1] : [1, 0]).map((i) => ({ name: i ? 'handoff' : pair.state === 'in_service' ? 'extend' : 'move', visit: pair })));
    const replies = await Promise.all(work.map(async (x) => ({ name: x.name, r: await acts[x.name]?.(x.visit) })));
    for (const { name, r } of replies) {
      if (!r) continue;
      expect(r.status, `${name} ${JSON.stringify(r.body)}`).toBeLessThan(500);
      if (r.status < 300) done[name] = (done[name] ?? 0) + 1;
      else refused.add(`${name}:${r.body.code}`);
    }
    expect(await broken(), `seed ${SEED}, round ${round}`).toEqual({ overlaps: [], lost: [], stranger: [], uncovered: [], length: [] });
    // Running visits end now and then, so that chairs become free for others to start.
    if (round % 6 === 5) {
      pass(5);
      await sql("UPDATE visits SET state = 'completed' WHERE state = 'in_service'");
    }
  }
  // The test means nothing unless each kind of change really happened, and really got in the way of another.
  for (const name of new Set(names)) expect(done[name] ?? 0, name).toBeGreaterThan(0);
  expect([...refused].filter((r) => /slot_unavailable|stale_version/.test(r)).length).toBeGreaterThan(2);
}, 30_000);
