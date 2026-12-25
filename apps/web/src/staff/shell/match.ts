const words = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** True when each typed word begins a word of the texts, so "cash dr" finds "Cash drawer". Nothing typed fits everything. */
export function matches(typed: string, ...texts: string[]): boolean {
  const there = texts.flatMap(words);
  const asked = words(typed);
  if (!asked.length) return typed.trim() === '';
  return asked.every((a) => there.some((w) => w.startsWith(a)));
}
