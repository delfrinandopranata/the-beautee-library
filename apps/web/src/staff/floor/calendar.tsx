import { useQuery } from '@tanstack/react-query';
import { addDays, toLocal, weekday } from '@tbl/domain';
import { CalendarOff, CalendarPlus, ChevronLeft, ChevronRight, Search, SlidersHorizontal, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Button, Choices, Failed, Field, Input, Loaded, Note, Select, Sheet } from '@/components/ui';
import { get } from '@/lib/api';
import { cn } from '@/lib/cn';
import { dateOr } from '@/lib/dates';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { StepsLeft } from '../settings/steps-left.tsx';
import { Agenda } from './agenda.tsx';
import { BlockDialog, ReleaseDialog } from './blocks.tsx';
import { type Block, bookAt, type Calendar, type CalendarVisit, hoursOn, isPlace, later, useCalendar, useToday } from './data.ts';
import { DayGrid, type Spot } from './day.tsx';
import { FindVisit, type FoundClient } from './lookup.tsx';
import { VisitDrawer, type Wish } from './visit-drawer.tsx';
import { Week } from './week.tsx';

const VIEWS = ['agenda', 'day', 'week'] as const;
type View = (typeof VIEWS)[number];
const STATUS = ['open', 'attention', 'held', 'confirmed', 'unanswered', 'arrived', 'in_service', 'completed', 'closed'] as const;
type Status = (typeof STATUS)[number];

const CLOSED = ['cancelled', 'no_show', 'expired'];

export interface Filters {
  staff: string;
  unit: string;
  status: Status;
}

/** One rule for every view, so the agenda and the day always agree. */
export function filtered(c: Calendar, f: Filters): CalendarVisit[] {
  const inStatus = (v: CalendarVisit) =>
    f.status === 'open'
      ? !CLOSED.includes(v.state)
      : f.status === 'closed'
        ? CLOSED.includes(v.state)
        : f.status === 'attention'
          ? v.attention
          : f.status === 'unanswered'
            ? v.state === 'confirmed' && !v.comingAt && !v.expectedAt
            : v.state === f.status;
  const by = (id: string) => new Set([...c.claims.filter((x) => x.resourceId === id).map((x) => x.visitId), ...c.items.filter((x) => x.staffId === id).map((x) => x.visitId)]);
  const staff = f.staff ? by(f.staff) : null;
  const unit = f.unit ? by(f.unit) : null;
  return c.visits.filter((v) => inStatus(v) && (!staff || staff.has(v.id)) && (!unit || unit.has(v.id)));
}

/** Monday first, as salon weeks are planned. */
const mondayOf = (date: string) => addDays(date, -((weekday(date) + 6) % 7));

export default function CalendarPage() {
  const { t, localDate } = useI18n();
  const { can } = useSession();
  const { timeZone } = useBranch();
  const today = useToday();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [fallback] = useState<View>(() => (matchMedia('(min-width: 768px)').matches ? 'day' : 'agenda'));
  const view = VIEWS.find((v) => v === params.get('view')) ?? fallback;
  const date = dateOr(params.get('date'), today);
  const filters: Filters = { staff: params.get('staff') ?? '', unit: params.get('unit') ?? '', status: STATUS.find((s) => s === params.get('status')) ?? 'open' };
  const visitId = params.get('visit');
  const [wish, setWish] = useState<Wish | null>(null);
  const [finding, setFinding] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const [release, setRelease] = useState<Block | null>(null);
  const [choosing, setChoosing] = useState(filtering(filters));
  const set = (change: Record<string, string | null>, replace = true) =>
    setParams(
      (p) => {
        for (const [k, v] of Object.entries(change)) v ? p.set(k, v) : p.delete(k);
        return p;
      },
      { replace, preventScrollReset: true },
    );
  const from = view === 'week' ? mondayOf(date) : date;
  const calendar = useCalendar(from, view === 'week' ? 7 : 1);
  const step = view === 'week' ? 7 : 1;
  const openVisit = (id: string) => {
    setWish(null);
    set({ visit: id }, false);
  };
  const heading = view === 'week' ? t('desk.week_of', { from: localDate(from, 'short'), to: localDate(addDays(from, 6), 'short') }) : localDate(date, 'full');
  const mayBlock = can('equipment.manage') || can('visits.override');
  return (
    <>
      <PageHeader
        title={t('desk.calendar')}
        actions={
          <>
            {can('visits.write') && (
              <Button asChild>
                <Link to={`/team/calendar/new?date=${later(date, today)}`}>
                  <CalendarPlus aria-hidden /> {t('desk.new_visit')}
                </Link>
              </Button>
            )}
            <Button variant="outline" className="max-sm:size-11 max-sm:p-0" onClick={() => setFinding(true)}>
              <Search aria-hidden /> <span className="max-sm:sr-only">{t('desk.find_open')}</span>
            </Button>
            {mayBlock && (
              <Button variant="outline" onClick={() => setBlocking(true)}>
                <CalendarOff aria-hidden /> {t('desk.block')}
              </Button>
            )}
          </>
        }
      />
      <StepsLeft />
      <Attention onVisit={openVisit} />
      <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto sm:flex-nowrap">
          <Button variant="outline" size="icon" aria-label={t(step === 7 ? 'desk.previous_week' : 'desk.previous_day')} onClick={() => set({ date: addDays(date, -step) })}>
            <ChevronLeft aria-hidden />
          </Button>
          <Button variant="outline" size="icon" aria-label={t(step === 7 ? 'desk.next_week' : 'desk.next_day')} onClick={() => set({ date: addDays(date, step) })}>
            <ChevronRight aria-hidden />
          </Button>
          <Button variant="outline" disabled={date === today} onClick={() => set({ date: null })}>
            {t('common.today')}
          </Button>
          <Input
            type="date"
            aria-label={t('common.date')}
            value={date}
            onChange={(e) => e.target.value && set({ date: e.target.value })}
            className="min-w-0 flex-[1_1_9rem] px-2 sm:w-auto sm:flex-none sm:px-3"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Choices
            layout="chips"
            className="max-sm:gap-1.5 max-sm:[&>button]:px-3"
            label={t('desk.view')}
            value={view}
            onValue={(v) => set({ view: v })}
            options={VIEWS.map((v) => ({ value: v, label: t(`desk.view.${v}`) }))}
          />
          <Button
            variant="outline"
            className={cn('max-sm:size-11 max-sm:p-0', filtering(filters) && 'border-primary bg-secondary')}
            aria-expanded={choosing}
            onClick={() => setChoosing(!choosing)}
          >
            <SlidersHorizontal aria-hidden /> <span className="max-sm:sr-only">{t(filtering(filters) ? 'desk.filters_on' : 'desk.filters')}</span>
          </Button>
        </div>
      </div>
      <h2 className="mb-3" aria-live="polite">
        {heading}
      </h2>
      <Loaded query={calendar} rows={6}>
        {(c) => {
          const visits = filtered(c, filters);
          const { closure } = hoursOn(c, date);
          return (
            <>
              {choosing && <FilterBar calendar={c} filters={filters} onFilter={(f) => set(f)} />}
              {closure && view !== 'week' && (
                <Note tone="attention" className="mb-4">
                  <Closure closure={closure} />
                </Note>
              )}
              {view === 'agenda' && <Agenda calendar={c} visits={visits} filtered={filtering(filters)} onVisit={openVisit} />}
              {view === 'day' && (
                <DayGrid
                  calendar={c}
                  visits={visits}
                  date={date}
                  filters={filters}
                  onVisit={openVisit}
                  onBlock={setRelease}
                  {...(can('visits.write')
                    ? {
                        onDrop: (id: string, to: Wish) => {
                          setWish(to);
                          set({ visit: id }, false);
                        },
                        onFree: (at: Spot) => navigate(bookAt(date, toLocal(at.start, timeZone).minute, at.staffId)),
                      }
                    : {})}
                />
              )}
              {view === 'week' && (
                <Week
                  calendar={c}
                  visits={visits}
                  from={from}
                  onVisit={openVisit}
                  onDay={(d) => set({ date: d, view: matchMedia('(min-width: 768px)').matches ? 'day' : 'agenda' })}
                />
              )}
              <BlockDialog open={blocking} onOpenChange={setBlocking} lanes={c.lanes} date={later(date, today)} />
              <ReleaseDialog block={release} lanes={c.lanes} onClose={() => setRelease(null)} />
            </>
          );
        }}
      </Loaded>
      <VisitDrawer
        visitId={visitId}
        wish={wish}
        onClose={() => {
          setWish(null);
          set({ visit: null });
        }}
      />
      <Sheet open={finding} onOpenChange={setFinding} title={t('desk.find_open')}>
        <FindVisit
          onVisit={(id) => {
            setFinding(false);
            openVisit(id);
          }}
          onBook={(c: FoundClient) => navigate(`/team/calendar/new`, { state: { client: { id: c.id, name: c.name } } })}
        />
      </Sheet>
    </>
  );
}

function Closure({ closure }: { closure: { reasonId: string; reasonEn: string } }) {
  const { t, pick } = useI18n();
  return <>{t('desk.closed_day', { reason: pick({ id: closure.reasonId, en: closure.reasonEn }) })}</>;
}

const filtering = (f: Filters) => Boolean(f.staff || f.unit || f.status !== 'open');

function FilterBar({ calendar, filters, onFilter }: { calendar: Calendar; filters: Filters; onFilter(f: Record<string, string>): void }) {
  const { t } = useI18n();
  return (
    <div className="mb-4 grid gap-3 sm:grid-cols-3">
      <Field label={t('desk.practitioner')}>
        <Select value={filters.staff} onChange={(e) => onFilter({ staff: e.target.value })}>
          <option value="">{t('common.all')}</option>
          {calendar.lanes
            .filter((l) => l.kind === 'person')
            .map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
        </Select>
      </Field>
      <Field label={t('desk.place')}>
        <Select value={filters.unit} onChange={(e) => onFilter({ unit: e.target.value })}>
          <option value="">{t('common.all')}</option>
          {calendar.lanes.filter(isPlace).map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('common.status')}>
        <Select value={filters.status} onChange={(e) => onFilter({ status: e.target.value === 'open' ? '' : e.target.value })}>
          {STATUS.map((s) => (
            <option key={s} value={s}>
              {t(`desk.status.${s}`)}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}

interface Flagged {
  id: string;
  reason: string;
  visitId: string;
  code: string;
  starts: number;
  client: string | null;
  resource: string | null;
}

/** Visits that lost a person, place or opening hours, on any date. */
function Attention({ onVisit }: { onVisit(id: string): void }) {
  const { t, date, time } = useI18n();
  const b = useBranch();
  const [open, setOpen] = useState(false);
  const list = useQuery({ queryKey: ['calendar', b.id, 'attention'], queryFn: () => get<{ items: Flagged[] }>(`/v1/branches/${b.id}/interventions`), refetchInterval: 120_000 });
  const items = list.data?.items ?? [];
  // Silence here means that every visit can go ahead, so a check that failed must not look like that.
  if (!list.data && list.error) return <Failed className="mb-4" part={t('desk.attention')} error={list.error} onRetry={() => list.refetch()} />;
  if (!items.length) return null;
  return (
    <>
      <Note
        tone="attention"
        className="mb-4"
        action={
          <Button variant="outline" onClick={() => setOpen(true)}>
            {t('desk.attention_open')}
          </Button>
        }
      >
        {t('desk.attention_count', { count: items.length })}
      </Note>
      <Sheet open={open} onOpenChange={setOpen} title={t('desk.attention')} description={t('desk.attention_hint')}>
        <ul className="grid">
          {items.map((i) => (
            <li key={i.id} className="border-b border-border last:border-0">
              <button
                type="button"
                className="flex w-full items-start gap-3 py-3 text-left hover:bg-secondary"
                onClick={() => {
                  setOpen(false);
                  onVisit(i.visitId);
                }}
              >
                <TriangleAlert className="mt-0.5 size-5 shrink-0 text-attention" aria-hidden />
                <span>
                  <span className="block font-bold">{i.client ?? i.code}</span>
                  <span className="tabular block">
                    {date(i.starts, b.timeZone)}, {time(i.starts, b.timeZone)}
                  </span>
                  <span className="block text-sm text-muted-foreground">
                    {t(`desk.attention.${i.reason}` as 'desk.attention.closure')}
                    {i.resource ? ` (${i.resource})` : ''}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </>
  );
}
