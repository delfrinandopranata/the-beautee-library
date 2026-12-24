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
  /** Listed prices already contain tax and service charge. */
  inclusive: boolean;
  /** Service charge on net sales. Tax is worked out on sales plus service charge. */
  serviceBps?: number;
}

export interface SaleLine {
  id: string;
  kind: 'service' | 'product' | 'package' | 'membership' | 'gift';
  amount: number;
  /**
   * 'exempt' is value sold for later use: no tax, charge or discount until it is used.
   * 'prepaid' was paid earlier, so its amount already contains tax and charge.
   */
  mode?: 'normal' | 'exempt' | 'prepaid';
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
  serviceCharge: number;
  /** Sales value excluding tax and service charge. */
  earned: number;
}

export interface PricedSale {
  lines: PricedLine[];
  applied: { id: string; amount: number }[];
  subtotal: number;
  discount: number;
  tax: number;
  serviceCharge: number;
  /** Net sales, without tax and service charge. */
  earned: number;
  total: number;
  /** Part of the total that was paid for earlier. */
  prepaid: number;
}

/** Remove a rate that is contained in an amount, rounding half up. */
function without(amount: number, rate: number): number {
  const d = BigInt(10_000 + rate);
  return Number((BigInt(amount) * 20_000n + d) / (2n * d));
}

/** Split amounts into sales, service charge and tax. Parts always add up to the rounded totals. */
function breakdown(amounts: readonly number[], tax: TaxRule) {
  const net = amounts.reduce((a, b) => a + b, 0);
  const service = tax.serviceBps ?? 0;
  if (tax.inclusive) {
    const beforeTax = without(net, tax.rateBps);
    const taxes = allocate(net - beforeTax, amounts);
    const rest = amounts.map((a, i) => a - (taxes[i] ?? 0));
    const charges = allocate(beforeTax - without(beforeTax, service), rest);
    return { taxes, charges, earned: rest.map((r, i) => r - (charges[i] ?? 0)) };
  }
  const charge = bps(net, service);
  return { taxes: allocate(bps(net + charge, tax.rateBps), amounts), charges: allocate(charge, amounts), earned: [...amounts] };
}

export function priceSale(lines: readonly SaleLine[], discounts: readonly Discount[], tax: TaxRule): PricedSale {
  const left = lines.map((l) => idr(l.amount));
  const mode = (i: number) => lines[i]?.mode ?? 'normal';
  const open = (i: number) => mode(i) === 'normal';
  const applied: { id: string; amount: number }[] = [];
  const ordered = [...discounts].sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const d of ordered) {
    const base = left.map((v, i) => (open(i) && (!d.lineIds || d.lineIds.includes(lines[i]?.id ?? '')) ? v : 0));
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
  // Each group is rounded once, so the lines of a group add up to its tax and charge.
  const groups = {
    normal: tax,
    exempt: { rateBps: 0, inclusive: false },
    prepaid: { ...tax, inclusive: true },
  };
  const priced = lines.map((l, i) => ({ ...l, discount: l.amount - (left[i] ?? 0), net: left[i] ?? 0, tax: 0, serviceCharge: 0, earned: 0 }));
  for (const [name, rule] of Object.entries(groups)) {
    const members = priced.filter((_, i) => mode(i) === name);
    const parts = breakdown(
      members.map((m) => m.net),
      rule,
    );
    members.forEach((m, i) => {
      m.tax = parts.taxes[i] ?? 0;
      m.serviceCharge = parts.charges[i] ?? 0;
      m.earned = parts.earned[i] ?? 0;
    });
  }
  const sum = (pick: (l: PricedLine) => number) => priced.reduce((a, l) => a + pick(l), 0);
  const totals = { tax: sum((l) => l.tax), serviceCharge: sum((l) => l.serviceCharge), earned: sum((l) => l.earned) };
  return {
    lines: priced,
    applied,
    subtotal: sum((l) => l.amount),
    discount: sum((l) => l.discount),
    ...totals,
    total: totals.earned + totals.serviceCharge + totals.tax,
    prepaid: sum((l) => (l.mode === 'prepaid' ? l.net : 0)),
  };
}

/** Commission pool on net service sales, then split by approved weights. */
export function commission(base: number, rateBps: number, weights: readonly number[]): number[] {
  return allocate(bps(base, rateBps), weights);
}

/** What a line amounts to on the bill. */
export function lineTotal(l: { earned: number; tax: number; serviceCharge: number }): number {
  return l.earned + l.tax + l.serviceCharge;
}

/**
 * Part of an original amount to take back so that, over any number of partial refunds, the
 * reversals end exactly at the original. `done` was reversed before, `returned` counts this refund too.
 */
export function reversal(original: number, base: number, returned: number, done: number): number {
  if (base <= 0) return 0;
  const target = returned >= base ? original : Number((BigInt(original) * BigInt(idr(returned))) / BigInt(base));
  return Math.max(0, target - done);
}

export function expectedCash(d: { opening: number; cashSales: number; cashRefunds: number; cashIn: number; cashOut: number }): number {
  return d.opening + d.cashSales + d.cashIn - d.cashRefunds - d.cashOut;
}

/** Rupiah is written with dots in both languages. The number formatter of the runtime gives the same text but is slow to start. */
export function formatIdr(amount: number, _locale: 'id' | 'en' = 'id'): string {
  const digits = String(Math.round(Math.abs(amount))).replace(/\B(?=(\d{3})+$)/g, '.');
  return `${amount < 0 ? '−' : ''}Rp${digits}`;
}
