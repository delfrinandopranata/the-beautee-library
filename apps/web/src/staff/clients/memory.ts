/**
 * Remembers a filter while the app stays open, so going back from a profile returns to the same
 * list. It lives in memory only: nothing about a client is written to the device.
 */
const kept = new Map<string, unknown>();
export const recallHere = <T>(key: string) => kept.get(key) as T | undefined;
export const rememberHere = (key: string, value: unknown): void => void kept.set(key, value);
