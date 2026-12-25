import { beforeAll, describe, expect, it } from 'vitest';
import { openDay } from './care-helpers.ts';
import { openDrawer, storedValue } from './finance-helpers.ts';
import { at, type World, world } from './helpers.ts';
import { drain, ok, paidVisit, refusal, sql, tick, url } from './insight-helpers.ts';

let w: World;
beforeAll(async () => {
  openDay();
  w = await world();
  await openDrawer(w);
  await storedValue(w, true);
  ok(await w.owner.post('/v1/loyalty', { earnPer: 10_000, pointValue: 500, validDays: 365, maxShareBps: 5000 }));
});

describe('TBL-082 the record of points', () => {
  it('cannot be changed or deleted, and stays complete when the client is erased', async () => {
    const v = await paidVisit(w, at(2, '10:00'));
    await drain();
    const rows = () => sql('SELECT id, client_id, kind, amount, source FROM points WHERE client_id = ?', v.clientId);
    const before = await rows();
    expect(before).toMatchObject([{ kind: 'earn', amount: 30 }]);
    expect(await refusal('DELETE FROM points WHERE client_id = ?', v.clientId)).toBe('points_immutable');
    expect(await refusal('UPDATE points SET amount = 1 WHERE client_id = ?', v.clientId)).toBe('points_immutable');
    const { id } = ok(await w.manager.post(url(w, `clients/${v.clientId}/privacy-requests`), { kind: 'deletion', detail: '' }));
    ok(await w.manager.post(url(w, `privacy/requests/${id}/verify`), { how: 'document', version: 1 }));
    ok(await w.manager.post(url(w, `privacy/requests/${id}/complete`), { outcome: '', forfeits: true, version: 2 }));
    await tick();
    expect((await sql('SELECT anonymized_at FROM clients WHERE id = ?', v.clientId))[0].anonymized_at).not.toBeNull();
    expect(await rows()).toEqual(before);
  });
});
