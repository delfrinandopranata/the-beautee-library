import { recall, remember } from '@/lib/store';

/** Seconds a count that was not handed in is kept. The server looks back just as far. */
const KEPT = 12 * 3600;

export interface CountDraft {
  startedAt: number;
  reason: string;
  /** What was counted for each lot, and when. */
  lots: Record<string, { counted: number; at: number }>;
}

const now = () => Math.floor(Date.now() / 1000);
const key = (branchId: string, userId: string) => `count.${branchId}.${userId}`;

/** A phone closes pages by itself when it is locked, so a count lives on the device until it is handed in. It holds quantities only. */
export function readCount(branchId: string, userId: string): CountDraft | null {
  try {
    const d = JSON.parse(recall(key(branchId, userId)) ?? 'null') as CountDraft | null;
    if (!d) return null;
    const lots = Object.fromEntries(Object.entries(d.lots).filter(([, l]) => l.at > now() - KEPT));
    return Object.keys(lots).length ? { ...d, lots } : null;
  } catch {
    return null;
  }
}

/** False when the device refuses to keep it. */
export function keepCount(branchId: string, userId: string, draft: CountDraft | null): boolean {
  const text = draft && Object.keys(draft.lots).length ? JSON.stringify(draft) : null;
  remember(key(branchId, userId), text);
  return recall(key(branchId, userId)) === text;
}

export const emptyCount = (): CountDraft => ({ startedAt: now(), reason: '', lots: {} });
export const countLine = (counted: number) => ({ counted, at: now() });
