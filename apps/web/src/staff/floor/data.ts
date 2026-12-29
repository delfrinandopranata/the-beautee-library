import { useQuery } from '@tanstack/react-query';
import { addDays, type CancelWhy, dayBounds, toLocal, weekday } from '@tbl/domain';
import type { VisitState } from '@/components/visits';
import { ask, get } from '@/lib/api';
import type { Bilingual } from '@/lib/i18n';
import { useBranch } from '@/lib/session';

export interface CalendarVisit {
  id: string;
  code: string;
  state: VisitState;
  source: string;
  starts: number;
  ends: number;
  version: number;
  total: number;
  priceState: 'agreed' | 'estimate';
  holdExpires: number;
  depositRequired: number;
  partyId: string | null;
  seriesId: string | null;
  arrivedAt: number | null;
  /** When a client who is running late says they will be there. */
  expectedAt: number | null;
  /** When the client said that they are coming. */
  comingAt: number | null;
  client: string | null;
  attention: boolean;
}
export interface CalendarItem {
  id: string;
  visitId: string;
  titleId: string;
  titleEn: string;
  staffId: string | null;
  staff: string | null;
  starts: number;
  ends: number;
}
export interface Claim {
  visitId: string;
  resourceId: string;
  starts: number;
  ends: number;
}
export interface Block {
  id: string;
  resourceId: string;
  kind: 'maintenance' | 'manual' | 'leave';
  starts: number;
  ends: number;
  reason: string;
}
export interface Lane {
  id: string;
  kind: string;
  name: string;
  condition: string;
}
export interface Calendar {
  /** The visits that are paid in full, when the day sheet asked for them. */
  paid?: string[];
  asOf: number;
  visits: CalendarVisit[];
  items: CalendarItem[];
  claims: Claim[];
  blocks: Block[];
  lanes: Lane[];
  hours: { weekday: number; opens: number; closes: number }[];
  closures: { dateFrom: string; dateTo: string; reasonId: string; reasonEn: string }[];
}

export interface DeskOption {
  id: string;
  groupKey: string | null;
  required: boolean;
  name: Bilingual;
  priceDelta: number;
  minutesDelta: number;
  excludes: string[];
}
export interface DeskService {
  id: string;
  categoryId: string;
  name: Bilingual;
  priceType: string;
  priceMin: number;
  priceMax: number;
  minutes: number;
  options: DeskOption[];
}
export interface DeskCatalog {
  categories: { id: string; name: Bilingual }[];
  services: DeskService[];
  people: { id: string; name: string; services: string[] }[];
}

export interface Selection {
  serviceId: string;
  optionIds: string[];
  staffId: string | null;
}

export interface Slot {
  start: number;
  end: number;
  staff?: { id: string | null; name: string | null }[];
}
export interface Availability {
  quote: { id: string; total: number; totalMax: number; priceState: string; minutes: number; deposit: number };
  date: string;
  timeZone: string;
  slots: Slot[];
  next: string[];
}

/** Whether the forms of a visit let work start. The desk never learns what they say. */
export type DeskReadiness = 'none' | 'missing' | 'review' | 'deferred' | 'ready';

export interface VisitDetail {
  id: string;
  code: string;
  state: VisitState;
  version: number;
  starts: number;
  ends: number;
  holdExpires: number | null;
  branch: { id: string; name: string; timeZone: string };
  items: {
    id: string;
    serviceId: string;
    title: Bilingual;
    staffId: string | null;
    preferredStaffId: string | null;
    optionIds: string[];
    staff: string | null;
    starts: number;
    ends: number;
    price: number;
    priceMax: number;
    priceType: string;
  }[];
  total: number;
  totalMax: number;
  priceState: 'agreed' | 'estimate';
  deposit: { required: number; verified: number };
  source: string;
  requestNote: string;
  partyId: string | null;
  seriesId: string | null;
  /** After how many days the first of these services is due again. */
  rebookDays: number | null;
  returnAsked: boolean;
  arrivedAt: number | null;
  coming: { saidAt: number | null };
  late: { expectedAt: number | null };
  startedAt: number | null;
  /** Why the client cancelled, if they said so. */
  cancelWhy: CancelWhy | null;
  client: { id: string; name: string; phone: string; email: string; contact: string; locale: string; account: boolean } | null;
  outcomes: Record<'client' | 'salon' | 'no_show', Outcome>;
  noShowFrom: number;
  /** The late fee that someone else has to agree to waive when the salon cancels, or 0. */
  salonWaits: number;
  /** The same when the client cancels after reception moved a late visit further away. */
  clientWaits: number;
  readiness: DeskReadiness;
  /** Things of this client that the outlet keeps. */
  leftBehind: { id: string; what: string; place: string }[];
  history: { at: number; kind: string; actor: string | null; detail: Record<string, unknown> }[];
  attention: { id: string; reason: string; note: string; at: number }[];
  units: { id: string; name: string; kind: string; starts: number; ends: number }[];
}
export interface Outcome {
  late: boolean;
  fee: number;
  refundable: number;
  withheld: number;
}

export const PLACES = ['chair', 'room', 'station'];
export const isPlace = (l: { kind: string }) => PLACES.includes(l.kind);

export function useToday(): string {
  const { timeZone } = useBranch();
  return toLocal(Math.floor(Date.now() / 1000), timeZone).date;
}

/** The later of two local dates. They are text, so they cannot go through Math.max. */
export const later = (a: string, b: string): string => [a, b].sort()[1] ?? a;

/** The page for a new visit, with a free time of one person from the calendar filled in. */
export const bookAt = (date: string, minute: number, staffId: string) => `/team/calendar/new?${new URLSearchParams({ date, at: String(minute), staff: staffId })}`;
/** Where the same services are booked for the same client once more. */
export const bookNext = (visitId: string) => `/team/calendar/new?again=${visitId}`;

interface ClientVisit {
  id: string;
  starts: number;
  items: { serviceId: string; title: Bilingual; staffId: string | null; staff: string | null; optionIds: string[] }[];
}

/** What a client already has booked here, and what was done last time. */
export function useClientVisits(clientId: string | null) {
  const b = useBranch();
  return useQuery({
    queryKey: ['client-visits', b.id, clientId ?? ''],
    queryFn: () => get<{ locale: string; next: ClientVisit[]; last: ClientVisit | null }>(`/v1/branches/${b.id}/desk/clients/${clientId}/visits`),
    enabled: Boolean(clientId),
  });
}

/** The services of an earlier visit as a new choice, by the same people where they still do them, and what is no longer offered. */
export function sameAgain(
  items: Pick<ClientVisit['items'][number], 'serviceId' | 'title' | 'staffId' | 'optionIds'>[],
  c: DeskCatalog,
  by?: string | null,
): { selections: Selection[]; gone: Bilingual[] } {
  const able = (staffId: string | null | undefined, serviceId: string) => c.people.some((p) => p.id === staffId && p.services.includes(serviceId));
  const offered = items.map((i) => ({ i, service: c.services.find((s) => s.id === i.serviceId) }));
  return {
    selections: offered.flatMap(({ i, service }) =>
      service
        ? [
            {
              serviceId: service.id,
              optionIds: i.optionIds.filter((o) => service.options.some((x) => x.id === o)),
              staffId: [by, i.staffId].find((s) => able(s, service.id)) ?? null,
            },
          ]
        : [],
    ),
    gone: offered.filter((x) => !x.service).map((x) => x.i.title),
  };
}

export const calendarKey = (branchId: string) => ['calendar', branchId] as const;
export const visitKey = (branchId: string, id: string) => ['desk-visit', branchId, id] as const;

/** Every list a change to a visit can alter. */
export const visitLists = (branchId: string) => [
  ['calendar', branchId],
  ['desk-visit', branchId],
  ['arrivals', branchId],
  ['queue', branchId],
  ['series', branchId],
  ['party', branchId],
  ['handoffs', branchId],
  ['client-visits', branchId],
];

export function useCalendar(from: string, days: number, paid = false) {
  const b = useBranch();
  const start = dayBounds(from, b.timeZone).start;
  const end = dayBounds(addDays(from, days - 1), b.timeZone).end;
  return useQuery({
    queryKey: [...calendarKey(b.id), from, days, paid],
    queryFn: () => get<Calendar>(`/v1/branches/${b.id}/calendar?from=${start}&to=${end}${paid ? '&paid=1' : ''}`),
    refetchInterval: 60_000,
  });
}

export function useDeskVisit(id: string | null) {
  const b = useBranch();
  return useQuery({ queryKey: visitKey(b.id, id ?? ''), queryFn: () => get<VisitDetail>(`/v1/branches/${b.id}/visits/${id}`), enabled: Boolean(id) });
}

/** What cancelling a visit now would cost, by who cancels. */
export interface Ending {
  fee: { client: number; salon: number };
  lost: { client: number; salon: number };
}
export interface Party {
  id: string;
  name: string;
  payer: string | null;
  visits: { id: string; code: string; state: VisitDetail['state']; starts: number; ends: number; total: number; totalMax: number; guest: string }[];
  total: number;
  totalMax: number;
  /** The guests who can still be cancelled together, and what that costs now. */
  endings: ({ id: string } & Ending)[];
  /** Someone else has to agree when a late visit is cancelled and no fee is due. */
  salonWaits: boolean;
}
export function useParty(id: string) {
  const b = useBranch();
  return useQuery({ queryKey: ['party', b.id, id], queryFn: () => get<Party>(`/v1/branches/${b.id}/parties/${id}`) });
}

export const MAX_PARTY = 8;
/** The guests of a group who still come. */
export const coming = (p: Party) => p.visits.filter((v) => !['cancelled', 'no_show', 'expired'].includes(v.state));
/** How many more can join a group, which is nobody once its day is over. */
export function roomInParty(p: Party, today: string, timeZone: string): number {
  const first = coming(p)[0];
  return first && toLocal(first.starts, timeZone).date >= today ? MAX_PARTY - coming(p).length : 0;
}

export function useDeskCatalog() {
  const b = useBranch();
  return useQuery({ queryKey: ['desk-services', b.id], queryFn: () => get<DeskCatalog>(`/v1/branches/${b.id}/desk/services`), staleTime: 300_000 });
}

/** Is every required choice made? The server decides again. */
export function selectionReady(list: readonly Selection[], services: readonly DeskService[]): boolean {
  return (
    list.length > 0 &&
    list.every((s) => {
      const service = services.find((x) => x.id === s.serviceId);
      if (!service) return false;
      const groups = new Set(service.options.filter((o) => o.required && o.groupKey).map((o) => o.groupKey));
      return [...groups].every((g) => service.options.some((o) => o.groupKey === g && s.optionIds.includes(o.id)));
    })
  );
}

export function useAvailability(selections: readonly Selection[], date: string, ready: boolean) {
  const b = useBranch();
  return useQuery({
    queryKey: ['desk-times', b.id, date, selections],
    queryFn: () => ask<Availability>('/v1/availability', { branchId: b.id, selections, date }),
    enabled: ready && Boolean(date),
    staleTime: 15_000,
  });
}

export function hoursOn(c: Pick<Calendar, 'hours' | 'closures'>, date: string) {
  const closure = c.closures.find((x) => x.dateFrom <= date && date <= x.dateTo) ?? null;
  const list = c.hours.filter((h) => h.weekday === weekday(date));
  return { closure, open: closure ? [] : list };
}
