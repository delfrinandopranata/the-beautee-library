const LEFT = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
const right = (n: number) => [...(LEFT[n] ?? '')].map((b) => (b === '0' ? '1' : '0')).join('');
const mirrored = (n: number) => [...right(n)].reverse().join('');

/** The bars of a shop barcode as ones and zeros. Null for any other code: a wrong bar would sell another product. */
export function shopBars(code: string): string | null {
  const digits = code.replace(/[\s-]/g, '');
  if (!/^(\d{8}|\d{12}|\d{13})$/.test(digits)) return null;
  // The American code of twelve digits is the same one with a nought in front.
  const d = [...(digits.length === 12 ? `0${digits}` : digits)].map(Number);
  const sum = d.slice(0, -1).reduceRight((s, n, i, all) => s + n * ((all.length - i) % 2 ? 3 : 1), 0);
  if ((10 - (sum % 10)) % 10 !== d.at(-1)) return null;
  const half = d.length === 8 ? 4 : 6;
  const first = d.length === 8 ? d.slice(0, 4) : d.slice(1, 7);
  const parity = d.length === 8 ? 'LLLL' : (PARITY[d[0] ?? 0] ?? '');
  return `101${first.map((n, i) => (parity[i] === 'G' ? mirrored(n) : LEFT[n])).join('')}01010${d.slice(-half).map(right).join('')}101`;
}
