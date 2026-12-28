import { useQuery } from '@tanstack/react-query';
import { get } from '@/lib/api';
import { type Bilingual, isKey, useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';

export interface Change {
  id: number;
  at: number;
  who: string | null;
  kind: string;
  action: string;
  target: string | null;
}
export interface HistoryEntry extends Change {
  /** One person did both halves of something that normally takes two. */
  alone: boolean;
  amount: number | null;
  /** What the changed thing is called today. Never a client. */
  about: Bilingual | null;
  visit: { id: string; code: string } | null;
  clientId: string | null;
  requestId: string;
}
export interface HistoryPage {
  entries: HistoryEntry[];
  next: number | null;
  people: { id: string; name: string }[];
}

export interface Day {
  day: string;
  requests: number;
  read: number;
  written: number;
  scheduled: number;
  errors: number;
  conflicts: number;
  throttled: number;
}
export interface FailedTask {
  id: string;
  topic: string;
  reason: string | null;
  attempts: number;
  requestId: string;
  failedAt: number;
  branch: string | null;
  timeZone: string | null;
}
export const DRILL_CHECKS = ['bookings', 'claims', 'consents', 'deposits', 'journals', 'relations', 'protections'] as const;
export type DrillCheck = (typeof DRILL_CHECKS)[number];
export interface Drill {
  id: string;
  startedAt: number;
  finishedAt: number;
  release: string;
  passed: boolean;
  checks: Partial<Record<DrillCheck, boolean>>;
  who: string | null;
}
export interface Waiting {
  n: number;
  since: number | null;
}
export const WARNINGS = [
  'allowance_critical',
  'allowance_paused',
  'allowance_look',
  'storage',
  'schedule_quiet',
  'failed_tasks',
  'tasks_late',
  'late_money',
  'unverified_money',
  'book_gaps',
  'stuck_holds',
  'failures',
  'conflicts',
  'throttled',
  'drill_failed',
  'drill_missing',
] as const;
export type Warning = (typeof WARNINGS)[number];
export interface Operations {
  asOf: number;
  environment: 'local' | 'preview' | 'production';
  version: string;
  release: string;
  warnings: { kind: Warning; n: number; since: number | null }[];
  limits: { requests: number; read: number; written: number; storage: number };
  storage: number | null;
  paused: boolean;
  pausesAt: number;
  optionalJobs: number;
  days: Day[];
  queue: Waiting;
  failed: FailedTask[];
  holds: Waiting;
  lateMoney: Waiting;
  unverified: Waiting;
  gaps: { bills: number; payments: number; journals: number; statements: number };
  drills: Drill[];
}
export interface Trace {
  requestId: string;
  changes: (Change & { branch: string | null })[];
  tasks: { id: string; topic: string; state: string; attempts: number; dueAt: number; doneAt: number | null }[];
}

export const OPS = ['ops'];
export const useOperations = () => useQuery({ queryKey: OPS, queryFn: () => get<Operations>('/v1/ops') });

/** Words for recorded codes. A code from an older release still reads as a sentence. */
export function useWords() {
  const { t, date, time } = useI18n();
  const b = useBranch();
  const zone = b.timeZone;
  return {
    did: (action: string) => {
      const key = `audit.${action}`;
      return t(isKey(key) ? key : 'audit.other');
    },
    by: (c: Pick<Change, 'who' | 'kind'>) => {
      if (c.who) return c.who;
      const key = `audit.by.${c.kind}`;
      return t(isKey(key) ? key : 'audit.by.system');
    },
    task: (topic: string) => {
      const key = `system.task.${topic}`;
      return t(isKey(key) ? key : 'system.task.other');
    },
    when: (at: number) => `${date(at, zone)}, ${time(at, zone)}`,
  };
}
