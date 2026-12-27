import { bookVisit, type Colleague, colleague, enter, finishVisit, joins, outlet, person, startVisit } from './care-scene.ts';
import { BASE, salon } from './env.ts';
import { Visitor } from './salon.ts';

/** Arrange what checkout and finance screens start from, through the same API that the app uses. */
export { bookVisit, type Colleague, colleague, enter, outlet, person };
export const today = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
let n = 0;
const unique = () => `${Date.now().toString(36)}${++n}`.toUpperCase();

export async function storedValue(enabled: boolean) {
  await (await person('owner')).put(`${outlet()}/features`, { feature: 'stored_value', enabled });
}
export async function ensureDrawer(opening = 200_000): Promise<string> {
  const desk = await person('desk');
  const { current } = await desk.get(`${outlet()}/drawers`);
  if (current) return current.id;
  try {
    return (await desk.post(`${outlet()}/drawers`, { opening })).id;
  } catch (e) {
    // Another file may have opened it in the meantime.
    const { current: theirs } = await desk.get(`${outlet()}/drawers`);
    if (!theirs) throw e;
    return theirs.id;
  }
}
/**
 * An outlet with a drawer and two people of its own. Every cash test shares the drawer of the first
 * outlet, so a test that closes a drawer closes this one.
 */
export async function ownDrawer(name: string) {
  const mark = unique().toLowerCase();
  const { id } = await (await person('owner')).post('/v1/branches', { name, slug: `uji-${mark}`, timeZone: 'Asia/Jakarta' });
  const { api: desk } = await joins('Lia Laci', `lia-${mark}@example.test`, 'reception', id);
  const { api: manager } = await joins('Hadi Laci', `hadi-${mark}@example.test`, 'manager', id);
  const path = `/v1/branches/${id}/drawers`;
  await desk.post(path, { opening: 200_000 });
  return { desk, manager, path };
}
/** A product with stock on the shelf. */
export async function retail(name: string, price: number, qty = 20, barcode = ''): Promise<string> {
  const { id } = await (await person('stock')).post('/v1/stock/products', { sku: `E-${unique()}`, barcode, name, kind: 'retail', baseUnit: 'pc', packSize: 1, price });
  if (qty) await (await person('manager')).post(`${outlet()}/stock/products/${id}/opening`, { lotCode: 'A', qty, expiresOn: null, cost: 20_000 * qty });
  return id;
}
export const product = (refId: string, qty = 1) => ({ key: unique(), kind: 'product', refId, qty, amount: null, staff: [] });
export const plan = (kind: 'package' | 'membership', refId: string) => ({ key: unique(), kind, refId, qty: 1, amount: null, staff: [] });
export const gift = (amount: number) => ({ key: unique(), kind: 'gift', refId: null, qty: 1, amount, staff: [] });

/** Work that `who` just finished. Each file has a colleague of its own, so two files never want the same person at once. */
export async function doneVisit(who: Colleague, name: string, service: 'cut' | 'manicure' | 'brows' = 'cut') {
  const v = await bookVisit(service, who.staffId, name);
  await startVisit(who.api, v);
  await finishVisit(who.api, v);
  return v;
}
/** An issued bill for products or prepaid value, or for a finished visit. */
export async function bill(lines: object[], options: { visitId?: string; clientId?: string; tips?: object[] } = {}): Promise<{ id: string; number: string; due: number }> {
  const desk = await person('desk');
  const { id } = await desk.post(`${outlet()}/sales`, { visitId: options.visitId ?? null });
  let s = await desk.get(`${outlet()}/sales/${id}`);
  s = await desk.put(`${outlet()}/sales/${id}/cart`, {
    clientId: options.clientId ?? s.client?.id ?? null,
    lines,
    splits: {},
    promo: null,
    tips: options.tips ?? [],
    discounts: [],
    version: s.version,
  });
  await desk.post(`${outlet()}/sales/${id}/issue`, { version: s.version, total: s.totals.total });
  s = await desk.get(`${outlet()}/sales/${id}`);
  return { id, number: s.number, due: s.totals.due };
}
export async function pay(id: string, method: 'cash' | 'qris' | 'card' | 'transfer', reference = unique(), amount?: number) {
  const desk = await person('desk');
  const s = await desk.get(`${outlet()}/sales/${id}`);
  const due = amount ?? s.totals.due;
  const r = await desk.post(`${outlet()}/sales/${id}/tenders`, { method, amount: due, version: s.version, ...(method === 'cash' ? { given: due } : {}) });
  if (method === 'cash') return r;
  const { version } = await desk.get(`${outlet()}/sales/${id}`);
  return desk.post(`${outlet()}/sales/${id}/tenders/${r.id}/verify`, { reference, amount: due, seenInMerchantRecord: true, version });
}
export const findClient = async (name: string): Promise<string> => (await (await person('desk')).post(`${outlet()}/till/clients`, { search: name })).clients[0].id;

/** A client's own online booking that waits for a deposit, with the client's session. */
export async function heldBooking(name: string, dayOffset: number) {
  const client = await new Visitor(BASE).open();
  const { branch, service } = salon();
  const date = new Date(Date.now() + 7 * 3600_000 + dayOffset * 86400_000).toISOString().slice(0, 10);
  const { quote, slots } = await client.post('/v1/availability', { branchId: branch, selections: [{ serviceId: service.balayage, optionIds: [], staffId: null }], date });
  const { holdId } = await client.post('/v1/holds', { branchId: branch, quoteId: quote.id, offerId: slots[0].offerId });
  const b = await client.post('/v1/bookings', {
    holdId,
    contact: { name, phone: `+62 813 ${String(Date.now()).slice(-8)}`, email: '', preference: 'whatsapp' },
    policyId: quote.policyId,
    acceptTotal: quote.total,
  });
  return { id: b.visitId as string, code: b.code as string, deposit: quote.deposit as number, token: b.token as string, client };
}
