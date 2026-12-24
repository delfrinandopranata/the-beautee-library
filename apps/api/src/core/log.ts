/** Structured logs carry identifiers and codes only, never request bodies or client details. */
export function log(level: 'info' | 'warn' | 'error', event: string, fields: Record<string, string | number | boolean | null> = {}): void {
  console[level](JSON.stringify({ event, ...fields }));
}
