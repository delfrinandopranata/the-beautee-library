export interface Span {
  from: number;
  to: number;
}

/** Start times that follow each other without a gap, as one span. The step is the smallest distance between two of them. */
export function spans(starts: readonly number[]): Span[] {
  const sorted = [...new Set(starts)].sort((a, b) => a - b);
  const step = Math.min(...sorted.slice(1).map((s, n) => s - (sorted[n] ?? s)));
  const out: Span[] = [];
  for (const s of sorted) {
    const last = out.at(-1);
    if (last && s - last.to === step) last.to = s;
    else out.push({ from: s, to: s });
  }
  return out;
}
