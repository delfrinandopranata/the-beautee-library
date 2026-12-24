export type Locale = 'id' | 'en';
export const LOCALES: readonly Locale[] = ['id', 'en'];

/** Both languages must have exactly the same keys. A missing translation is a type error. */
export function define<K extends string>(messages: { id: Record<K, string>; en: Record<K, string> }): { id: Record<K, string>; en: Record<K, string> } {
  return messages;
}

/**
 * Fill {name} and choose plurals: {count|visit|visits}. Values are inserted as text, never as markup.
 */
export function format(template: string, params: Record<string, string | number> = {}): string {
  return template.replace(/\{(\w+)(?:\|([^|}]*)\|([^}]*))?\}/g, (whole, name: string, one?: string, many?: string) => {
    const value = params[name];
    if (value === undefined) return whole;
    if (one === undefined) return String(value);
    return Number(value) === 1 ? one : (many ?? one);
  });
}
