import { env } from 'cloudflare:workers';
import type { Ctx } from '../src/core/context.ts';
import { Db } from '../src/core/db.ts';
import { runAllJobs } from '../src/core/jobs.ts';
import { booked, clean, ok } from './care-helpers.ts';
import { at, type Client, day, key, now, pick, sql, type World } from './helpers.ts';

export { ok };
export const url = (w: World, path: string, branch = w.branch) => `/v1/branches/${branch}/${path}`;
let n = 0;

/** Turn one outlet setting on without touching the others. */
export async function configure(w: World, change: object): Promise<void> {
  const s = ok(await w.owner.get(url(w, 'settings')));
  ok(await w.owner.put(url(w, 'settings'), { ...s.settings, ...change }));
}
export const storedValue = async (w: World, enabled: boolean) => ok(await w.owner.put(url(w, 'features'), { feature: 'stored_value', enabled }));
export const openDrawer = async (w: World, opening = 200_000): Promise<string> => ok(await w.desk.post(url(w, 'drawers'), { opening })).id;

/** A retail product with stock on the shelf. */
export async function retail(w: World, price = 50_000, qty = 20): Promise<string> {
  const id = ok(await w.stock.post('/v1/stock/products', { sku: `RET-${++n}`, barcode: '', name: `Retail ${n}`, kind: 'retail', baseUnit: 'pc', packSize: 1, price })).id;
  ok(await w.manager.post(url(w, `stock/products/${id}/opening`), { lotCode: 'A', qty, expiresOn: null, cost: 20_000 * qty }));
  return id;
}
export const rate = async (w: World, rateBps: number, extra: object = {}) =>
  ok(await w.finance.post(url(w, 'commission-rules'), { applies: 'service', refId: null, staffId: null, rateBps, effectiveFrom: day(0), ...extra }));

/**
 * A visit whose work is done. The stages themselves are covered by the care tests, so the end state
 * is written directly here and only checkout runs through the API.
 */
export async function doneVisit(w: World, start: number, selections: object[] = [pick(w.service.colour, w.staff.rani)]) {
  const v = await booked(w, start, selections);
  await complete(v.id);
  return v;
}
export async function complete(visitId: string): Promise<void> {
  await sql("UPDATE visits SET state = 'arrived', version = version + 1 WHERE id = ?", visitId);
  await sql("UPDATE visits SET state = 'in_service', version = version + 1 WHERE id = ?", visitId);
  await sql("UPDATE visits SET state = 'completed', completed_at = ?, version = version + 1 WHERE id = ?", now(), visitId);
  await clean();
}

export const cart = (change: object = {}) => ({ clientId: null, lines: [], splits: {}, discounts: [], promo: null, tips: [], ...change });
export const product = (id: string, qty = 1, staff: object[] = []) => ({ key: `p${++n}`, kind: 'product', refId: id, qty, amount: null, staff });
export const prepaid = (kind: 'package' | 'membership', id: string) => ({ key: `s${++n}`, kind, refId: id, qty: 1, amount: null, staff: [] });
export const gift = (amount: number) => ({ key: `g${++n}`, kind: 'gift', refId: null, qty: 1, amount, staff: [] });

/** Open a sale, save its cart and return the server's view of it. */
export async function draft(w: World, change: object = {}, visitId: string | null = null, c: Client = w.desk) {
  const s = ok(await c.post(url(w, 'sales'), { visitId }));
  return ok(await c.put(url(w, `sales/${s.id}/cart`), { ...cart(change), version: ok(await c.get(url(w, `sales/${s.id}`))).version }));
}
export async function issue(w: World, d: { id: string; version: number; totals: { total: number } }, c: Client = w.desk) {
  return ok(await c.post(url(w, `sales/${d.id}/issue`), { version: d.version, total: d.totals.total }));
}
export const sale = async (w: World, id: string) => ok(await w.desk.get(url(w, `sales/${id}`)));
export async function payCash(w: World, id: string, amount?: number) {
  const s = await sale(w, id);
  const due = amount ?? s.totals.due;
  return ok(await w.desk.post(url(w, `sales/${id}/tenders`), { method: 'cash', amount: due, given: due, version: s.version }));
}
/** Start a payment and confirm it against the merchant record. */
export async function payWith(w: World, id: string, method: 'qris' | 'card' | 'transfer', reference: string, amount?: number) {
  const s = await sale(w, id);
  const due = amount ?? s.totals.due;
  const t = ok(await w.desk.post(url(w, `sales/${id}/tenders`), { method, amount: due, version: s.version }));
  ok(await w.desk.post(url(w, `sales/${id}/tenders/${t.id}/verify`), { reference, amount: due, seenInMerchantRecord: true, version: (await sale(w, id)).version }));
  return t.id as string;
}
/** A paid counter sale. */
export async function sold(w: World, change: object) {
  const d = await draft(w, change);
  const i = await issue(w, d);
  if (i.state !== 'settled') await payCash(w, d.id);
  return d.id as string;
}

/** A manual journal: finance enters it and the owner approves it. */
export async function journal(w: World, body: object): Promise<string> {
  const { id } = ok(await w.finance.post(url(w, 'journals'), body));
  ok(await w.owner.post(url(w, `book-requests/${id}/decide`), { approve: true }));
  return id;
}

/** Balance of an account: debits minus credits. */
export async function balance(w: World, account: string): Promise<number> {
  const [r] = await sql(
    'SELECT COALESCE(SUM(e.debit - e.credit), 0) AS n FROM entries e JOIN journals j ON j.id = e.journal_id WHERE j.branch_id = ? AND e.account = ?',
    w.branch,
    account,
  );
  return r.n;
}
/** Every journal is posted and balances. */
export async function booksBalance(): Promise<boolean> {
  const bad = await sql(
    'SELECT j.id FROM journals j LEFT JOIN entries e ON e.journal_id = j.id GROUP BY j.id HAVING j.posted = 0 OR COUNT(e.seq) < 2 OR SUM(e.debit) <> SUM(e.credit)',
  );
  return bad.length === 0;
}
/** Run the periodic jobs once, as the schedule does over time. */
export const runJobs = () =>
  runAllJobs({
    env,
    db: new Db(env.DB),
    actor: { kind: 'system', id: 'system', csrf: '' },
    requestId: 'req_test',
    locale: 'id',
    now: now(),
    ip: '',
    req: new Request('https://internal/cron'),
    setHeader: () => {},
    defer: () => {},
  } satisfies Ctx);
export { at, key };
