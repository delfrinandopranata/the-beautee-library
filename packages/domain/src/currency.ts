/**
 * What differs between the countries the salon can work in. Amounts are whole numbers of the smallest unit:
 * rupiah for IDR, sen for MYR. One salon uses one currency, because its price list is shared by all outlets.
 */
export const CURRENCIES = {
  IDR: { country: 'ID', symbol: 'Rp', decimals: 0, group: '.', point: ',', dial: '62', zone: 'Asia/Jakarta', coin: 1, notes: [10_000, 20_000, 50_000, 100_000] },
  MYR: { country: 'MY', symbol: 'RM', decimals: 2, group: ',', point: '.', dial: '60', zone: 'Asia/Kuala_Lumpur', coin: 5, notes: [500, 1000, 5000, 10_000] },
} as const;
export type Currency = keyof typeof CURRENCIES;

/** The currency a new salon starts with. The owner can change it until money has been recorded. */
export const currencyOf = (timeZone: string): Currency => (timeZone === 'Asia/Kuala_Lumpur' || timeZone === 'Asia/Kuching' ? 'MYR' : 'IDR');

/** An amount without its symbol, such as "180.000" or "1,250.50". The formatter of the runtime is slow to start. */
export function moneyDigits(amount: number, currency: Currency): string {
  const { decimals, group, point } = CURRENCIES[currency];
  const text = String(Math.round(Math.abs(amount))).padStart(decimals + 1, '0');
  const whole = text.slice(0, text.length - decimals).replace(/\B(?=(\d{3})+$)/g, group);
  return decimals ? `${whole}${point}${text.slice(-decimals)}` : whole;
}

/** Written the same way in every language of the app, as on the price lists of that country. */
export function formatMoney(amount: number, currency: Currency): string {
  return `${amount < 0 ? '−' : ''}${CURRENCIES[currency].symbol}${moneyDigits(amount, currency)}`;
}

/** The amount as a plain decimal number for spreadsheets and structured data: 12050 sen is 120.5. */
export const toDecimal = (amount: number, currency: Currency): number => amount / 10 ** CURRENCIES[currency].decimals;

/** Reads an amount as people type or paste it. Null when it is unclear, never a guess. */
export function parseMoney(text: string, currency: Currency): number | null {
  const { symbol, decimals, group } = CURRENCIES[currency];
  const bare = text.trim().replace(new RegExp(`^${symbol}\\s*`, 'i'), '');
  if (!decimals) return /^\d{1,3}([.,]\d{3})+$|^\d+$/.test(bare) ? Number(bare.replace(/\D/g, '')) : null;
  const found = new RegExp(`^(\\d{1,3}(?:${group}\\d{3})+|\\d+)(?:[.,](\\d{1,${decimals}}))?$`).exec(bare);
  return found ? Number((found[1] ?? '').replaceAll(group, '')) * 10 ** decimals + Number((found[2] ?? '').padEnd(decimals, '0')) : null;
}

/** 0812… and 012… become 62812… and 6012…, the form that WhatsApp and foreign phones expect. */
export function internationalPhone(phone: string, currency: Currency): string {
  const digits = phone.replace(/\D/g, '');
  return digits.startsWith('0') ? `${CURRENCIES[currency].dial}${digits.slice(1)}` : digits;
}

/**
 * Cash in Malaysia is counted to the nearest 5 sen, because 1 sen coins are no longer issued: 1, 2, 6 and 7
 * go down, 3, 4, 8 and 9 go up. Rupiah stays as it is.
 */
export function roundCash(amount: number, currency: Currency): number {
  const { coin } = CURRENCIES[currency];
  return Math.round(amount / coin) * coin;
}

/**
 * What a cash payment settles and what is really handed over. Only the cash that pays everything still due is
 * rounded. Any other part has to be an amount that coins can make, or null comes back.
 */
export function cashFor(amount: number, due: number, currency: Currency): { amount: number; cash: number } | null {
  const last = roundCash(due, currency);
  if (amount === due || amount === last) return { amount: due, cash: last };
  return amount % CURRENCIES[currency].coin === 0 ? { amount, cash: amount } : null;
}

/** Cash for one more refund of the same payment. All of them together give back exactly the cash that came in. */
export const cashBack = (amount: number, before: number, currency: Currency): number => roundCash(before + amount, currency) - roundCash(before, currency);

/** Amounts a client is likely to hand over: exactly, or with the notes of the country. */
export function likelyCash(due: number, currency: Currency): number[] {
  return [...new Set([due, ...CURRENCIES[currency].notes.map((n) => Math.ceil(due / n) * n)])].sort((a, b) => a - b).slice(0, 4);
}
