/** Money is always whole rupiah held in a safe integer. */
export class MoneyError extends RangeError {}

export function idr(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new MoneyError('invalid_amount');
  return value;
}

/** Multiply by basis points and round half up, without floating point drift. */
export function bps(amount: number, rate: number): number {
  idr(amount);
  idr(rate);
  return Number((BigInt(amount) * BigInt(rate) * 2n + 10_000n) / 20_000n);
}

/**
 * Split a pool by weight. Leftover rupiah go to the largest remainders first and
 * ties fall back to input order, so callers pass weights in stable ID order.
 */
export function allocate(pool: number, weights: readonly number[]): number[] {
  idr(pool);
  for (const w of weights) idr(w);
  const sum = weights.reduce((a, b) => a + BigInt(b), 0n);
  if (sum === 0n) {
    if (pool === 0) return weights.map(() => 0);
    throw new MoneyError('no_weights');
  }
  const parts = weights.map((w, i) => {
    const n = BigInt(pool) * BigInt(w);
    return { i, value: Number(n / sum), rem: n % sum };
  });
  let left = pool - parts.reduce((a, p) => a + p.value, 0);
  const order = [...parts].sort((a, b) => (a.rem === b.rem ? a.i - b.i : a.rem > b.rem ? -1 : 1));
  for (const p of order) {
    if (left <= 0) break;
    p.value++;
    left--;
  }
  return parts.map((p) => p.value);
}

export interface TaxRule {
  rateBps: number;
  inclusive: boolean;
}

export interface SaleLine {
  id: string;
  kind: 'service' | 'product';
  amount: number;
}

export interface Discount {
  id: string;
  /** Lower numbers apply first. */
  priority: number;
  type: 'fixed' | 'percent';
  /** Rupiah for fixed, basis points for percent. */
  value: number;
  /** Optional ceiling for percentage discounts. */
  cap?: number | null;
  /** Restrict to these line ids. Null means every line. */
  lineIds?: readonly string[] | null;
}

export interface PricedLine extends SaleLine {
  discount: number;
  /** Amount after discount, as shown on the price list. */
  net: number;
  tax: number;
  /** Sales value excluding tax. */
  earned: number;
}

export interface PricedSale {
  lines: PricedLine[];
  applied: { id: string; amount: number }[];
  subtotal: number;
  discount: number;
  tax: number;
  /** Net sales, without tax. */
  earned: number;
  total: number;
}

export function priceSale(lines: readonly SaleLine[], discounts: readonly Discount[], tax: TaxRule): PricedSale {
  const left = lines.map((l) => idr(l.amount));
  const applied: { id: string; amount: number }[] = [];
  const ordered = [...discounts].sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const d of ordered) {
    const base = left.map((v, i) => (!d.lineIds || d.lineIds.includes(lines[i]?.id ?? '') ? v : 0));
    const eligible = base.reduce((a, b) => a + b, 0);
    let amount = d.type === 'fixed' ? idr(d.value) : bps(eligible, d.value);
    if (d.cap != null) amount = Math.min(amount, idr(d.cap));
    amount = Math.min(amount, eligible);
    if (amount === 0) continue;
    allocate(amount, base).forEach((part, i) => {
      left[i] = (left[i] ?? 0) - part;
    });
    applied.push({ id: d.id, amount });
  }
  const net = left.reduce((a, b) => a + b, 0);
  const taxTotal = tax.inclusive ? net - Number((BigInt(net) * 20_000n + BigInt(10_000 + tax.rateBps)) / (2n * BigInt(10_000 + tax.rateBps))) : bps(net, tax.rateBps);
  const taxes = allocate(taxTotal, left);
  const priced = lines.map((l, i) => {
    const lineNet = left[i] ?? 0;
    const lineTax = taxes[i] ?? 0;
    return {
      ...l,
      discount: l.amount - lineNet,
      net: lineNet,
      tax: lineTax,
      earned: tax.inclusive ? lineNet - lineTax : lineNet,
    };
  });
  const subtotal = lines.reduce((a, l) => a + l.amount, 0);
  return {
    lines: priced,
    applied,
    subtotal,
    discount: subtotal - net,
    tax: taxTotal,
    earned: tax.inclusive ? net - taxTotal : net,
    total: tax.inclusive ? net : net + taxTotal,
  };
}

/** Commission pool on net service sales, then split by approved weights. */
export function commission(base: number, rateBps: number, weights: readonly number[]): number[] {
  return allocate(bps(base, rateBps), weights);
}

export function expectedCash(d: { opening: number; cashSales: number; cashRefunds: number; cashIn: number; cashOut: number }): number {
  return d.opening + d.cashSales + d.cashIn - d.cashRefunds - d.cashOut;
}

export function formatIdr(amount: number, locale: 'id' | 'en' = 'id'): string {
  const digits = new Intl.NumberFormat(locale === 'id' ? 'id-ID' : 'en-ID', {
    maximumFractionDigits: 0,
  }).format(Math.abs(amount));
  return `${amount < 0 ? '−' : ''}Rp${digits}`;
}
