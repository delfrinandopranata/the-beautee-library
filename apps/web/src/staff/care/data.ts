import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { VisitState } from '@/components/visits';
import { get } from '@/lib/api';
import type { Bilingual } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { type Change, useAction } from '@/lib/use-action';
import type { Aftercare, Offer } from '@/site/care/data';
import type { FormQuestion } from '@/site/care/questions';

export type CheckStatus = 'ok' | 'missing' | 'pending' | 'deferred' | 'outdated' | 'expired';
export interface Check {
  formKey: string;
  title: Bilingual;
  audience: 'client' | 'team';
  templateId: string;
  status: CheckStatus;
  flagged: number;
  overridden: boolean;
  questions: FormQuestion[];
}
export interface Stage {
  id: string;
  itemId: string;
  kind: string;
  name: Bilingual;
  plannedMinutes: number;
  handsOn: boolean;
  state: 'planned' | 'active' | 'paused' | 'complete';
  staff: string | null;
  startedAt: number | null;
  pausedAt: number | null;
  pausedSeconds: number;
  completedAt: number | null;
  version: number;
}
/** Seconds of work on a step so far, without its pauses. */
export const elapsed = (s: Pick<Stage, 'startedAt' | 'pausedAt' | 'pausedSeconds'> & { completedAt?: number | null }, now: number) =>
  s.startedAt === null ? 0 : Math.max(0, (s.completedAt ?? s.pausedAt ?? now) - s.startedAt - s.pausedSeconds);
export interface WorkItem {
  id: string;
  serviceId: string;
  title: Bilingual;
  staffId: string | null;
  staff: string | null;
  mine: boolean;
  signsIn: boolean;
  starts: number;
  ends: number;
  price: number;
  priceMax: number;
  priceType: string;
  options: { id: string; name: Bilingual; priceDelta: number; minutesDelta: number; chosen: boolean }[];
  /** Those on shift for the rest of the service come first. */
  colleagues: { id: string; name: string; onShift: boolean }[];
}
export interface Work {
  now: number;
  timeZone: string;
  id: string;
  code: string;
  state: VisitState;
  version: number;
  starts: number;
  ends: number;
  startedAt: number | null;
  completedAt: number | null;
  correctiveOf: string | null;
  mine: boolean;
  supervisor: boolean;
  privateOpen: boolean;
  clientId: string | null;
  client: string | null;
  requestNote: string;
  preferences: { key: string; value: string }[];
  price: { total: number; max: number; state: 'agreed' | 'estimate' };
  items: WorkItem[];
  stages: Stage[];
  ready: boolean;
  checks: Check[];
  overrides: { reason: string; at: number; person: string | null }[];
  units: { id: string; name: string; kind: string; condition: string; waiting: boolean }[];
  handoffs: { at: number; note: string; fromName: string | null; toName: string }[];
  nextAt: number | null;
  changes: Offer[];
  photos: { state: 'on' | 'feature_off' | 'storage_unavailable'; allowed: boolean | null };
  aftercare: Aftercare[];
  homeNote: string;
  returnDays: number | null;
}

export const workKey = (branchId: string) => ['care', branchId];
export const carePath = (branchId: string, visitId: string) => `/v1/branches/${branchId}/care/visits/${visitId}`;
export function useWork(visitId: string) {
  const b = useBranch();
  return useQuery({ queryKey: [...workKey(b.id), 'visit', visitId], queryFn: () => get<Work>(carePath(b.id, visitId)), refetchInterval: 30_000 });
}

export interface DayVisit {
  id: string;
  code: string;
  state: VisitState;
  client: string | null;
  /** No finished visit before this one is on record. */
  first: boolean;
  /** When a client who is running late says they will be there. */
  expectedAt: number | null;
  starts: number;
  ends: number;
  services: Bilingual[];
  units: string[];
  requestNote: string;
  handover: { from: string | null; note: string }[];
  /** Clean-up of the place after the service. */
  buffer: { start: number; end: number } | null;
  /** The step that runs now. */
  stage: (Bilingual & Pick<Stage, 'plannedMinutes' | 'handsOn' | 'startedAt' | 'pausedAt' | 'pausedSeconds'>) | null;
  offers: number;
  ready: boolean;
  open: { title: Bilingual; status: CheckStatus }[];
}
export interface MyDay {
  asOf: number;
  date: string;
  timeZone: string;
  linked: boolean;
  visits: DayVisit[];
  breaks: { kind: string; start: number; end: number }[];
  shift: { start: number; end: number }[];
  /** When this person's first visit after an empty day starts. */
  next: number | null;
}

export interface IntakeAnswers {
  id: string;
  formKey: string;
  number: number;
  title: Bilingual;
  visitId: string;
  submittedAt: number;
  review: 'pending' | 'reviewed' | 'deferred' | 'superseded';
  reviewNote: string;
  reviewedAt: number | null;
  reviewer: string | null;
  answers: { id: string; question: Bilingual; answer: Bilingual; flagged: boolean }[];
}
export type NoteKind = 'formula' | 'outcome' | 'note';
interface NoteVersion {
  number: number;
  body: string;
  author: string | null;
  at: number;
  reason: string;
}
export interface CareNote extends NoteVersion {
  id: string;
  kind: NoteKind;
  visitId: string;
  visitAt: number;
  code: string;
  earlier: NoteVersion[];
}
export interface History {
  clientId: string;
  client: string | null;
  via: 'visit' | 'grant';
  canWrite: boolean;
  /** There are older notes, visits or answers than these. */
  more: boolean;
  notes: CareNote[];
  visits: {
    id: string;
    code: string;
    starts: number;
    state: VisitState;
    correctiveOf: string | null;
    timeZone: string;
    outlet: string;
    titleId: string;
    titleEn: string;
    staff: string | null;
    minutes: number | null;
  }[];
  products: { visitId: string; product: string; unit: string; lot: string; qty: number; staff: string | null; at: number }[];
  preferences: { key: string; value: string }[];
  intakes: IntakeAnswers[];
}
/** Private records are not kept once the screen that shows them is closed. */
export const PRIVATE = { gcTime: 0, staleTime: 60_000, refetchOnWindowFocus: false } as const;

/** A change to a visit at work. When it is refused, the screen loads what is true now. */
export function useCareAction<T = unknown>(opts: Parameters<typeof useAction<T>>[0] = {}) {
  const b = useBranch();
  const queries = useQueryClient();
  const refresh = [workKey(b.id), ...(opts.refresh ?? [])];
  const a = useAction<T>({ ...opts, refresh });
  const run = (c: Change) => void a.runAsync(c).catch(() => queries.invalidateQueries({ queryKey: workKey(b.id) }));
  return { ...a, run };
}
