import { useQuery } from '@tanstack/react-query';
import { addDays, toLocal } from '@tbl/domain';
import { ChevronLeft, ChevronRight, CircleAlert, Coffee, Sparkles } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Empty, Loaded, Note } from '@/components/ui';
import { StateBadge } from '@/components/visits';
import { get } from '@/lib/api';
import { cn } from '@/lib/cn';
import { dateOr } from '@/lib/dates';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { ClockIn } from '../people/clock-in.tsx';
import { type DayVisit, elapsed, type MyDay, workKey } from './data.ts';
import { useServerTime } from './parts.tsx';

export default function MyDayPage() {
  const { t, localDate } = useI18n();
  const b = useBranch();
  const today = toLocal(Math.floor(Date.now() / 1000), b.timeZone).date;
  // The day is part of the address, so it is still there after a look at a visit.
  const [params, setParams] = useSearchParams();
  const date = dateOr(params.get('date'), today);
  const show = (day: string) => setParams(day === today ? {} : { date: day }, { replace: true });
  const q = useQuery({
    queryKey: [...workKey(b.id), 'my-day', date],
    queryFn: () => get<MyDay>(`/v1/branches/${b.id}/my-day?date=${date}`),
    refetchInterval: date === today ? 60_000 : false,
  });
  return (
    <>
      <PageHeader
        title={date === today ? t('care.day.title') : localDate(date, 'full')}
        description={date === today ? localDate(date, 'full') : undefined}
        actions={
          <>
            <Button variant="outline" size="icon" aria-label={t('care.day.earlier')} onClick={() => show(addDays(date, -1))}>
              <ChevronLeft aria-hidden />
            </Button>
            {date !== today && (
              <Button variant="outline" onClick={() => show(today)}>
                {t('common.today')}
              </Button>
            )}
            <Button variant="outline" size="icon" aria-label={t('care.day.later')} onClick={() => show(addDays(date, 1))}>
              <ChevronRight aria-hidden />
            </Button>
          </>
        }
      />
      <Loaded query={q}>
        {(d) => (
          <>
            {date === today && d.shift.length > 0 && <ClockIn />}
            <Day day={d} isToday={date === today} receivedAt={q.dataUpdatedAt} onDate={show} />
          </>
        )}
      </Loaded>
    </>
  );
}

function Day({ day, isToday, receivedAt, onDate }: { day: MyDay; isToday: boolean; receivedAt: number; onDate(date: string): void }) {
  const { t, time, date } = useI18n();
  const clock = useServerTime(day.asOf, receivedAt);
  if (!day.linked) return <Note tone="attention">{t('care.day.not_linked')}</Note>;
  const active = day.visits.filter((v) => v.state !== 'completed');
  const done = day.visits.filter((v) => v.state === 'completed');
  // Whoever is in a chair comes first, and that can be two: one waits for the colour while the other is cut. Else it is the next person to arrive.
  const seated = active.filter((v) => v.state === 'in_service');
  const now = isToday ? (seated.length ? seated : active.slice(0, 1)) : [];
  const rest = active.filter((v) => !now.includes(v));
  const shift = day.shift.map((s) => (s.end - s.start >= 86400 ? t('people.all_day').toLowerCase() : `${time(s.start, day.timeZone)}–${time(s.end, day.timeZone)}`)).join(', ');
  const lines = [...rest.map((v) => ({ at: v.starts, visit: v })), ...day.breaks.map((b) => ({ at: b.start, pause: b }))].sort((a, b) => a.at - b.at);
  if (!day.visits.length) {
    const { next } = day;
    return (
      <Empty
        title={t('care.day.empty')}
        action={
          next !== null && (
            <Button variant="outline" onClick={() => onDate(toLocal(next, day.timeZone).date)}>
              {t('care.day.next_on', { date: date(next, day.timeZone) })}
            </Button>
          )
        }
      >
        {shift ? t('care.day.shift', { hours: shift }) : t('care.day.off')}
      </Empty>
    );
  }
  return (
    <div className="grid gap-8">
      {now.length > 0 && (
        <div className="grid gap-4">
          {now.map((v) => (
            <Next key={v.id} visit={v} zone={day.timeZone} clock={clock} />
          ))}
        </div>
      )}
      {lines.length > 0 && (
        <section className="grid gap-3">
          <h2>{t(now.length ? 'care.day.after' : 'care.day.planned')}</h2>
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {lines.map((l) =>
              'visit' in l && l.visit ? (
                <Row key={l.visit.id} visit={l.visit} zone={day.timeZone} />
              ) : 'pause' in l && l.pause ? (
                <li key={`pause-${l.at}`} className="flex min-h-14 items-center gap-4 px-4 py-3 text-muted-foreground">
                  <span className="tabular w-28 shrink-0 whitespace-nowrap">
                    {time(l.pause.start, day.timeZone)}–{time(l.pause.end, day.timeZone)}
                  </span>
                  <Coffee className="size-5" aria-hidden /> {t(l.pause.kind === 'training' ? 'care.day.training' : 'care.day.break')}
                </li>
              ) : null,
            )}
          </ul>
        </section>
      )}
      {done.length > 0 && (
        <section className="grid gap-3">
          <h2>{t('care.day.done')}</h2>
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {done.map((v) => (
              <Row key={v.id} visit={v} zone={day.timeZone} />
            ))}
          </ul>
        </section>
      )}
      {shift && <p className="text-muted-foreground">{t('care.day.shift', { hours: shift })}</p>}
    </div>
  );
}

/** The client of this moment, readable from an arm's length. */
function Next({ visit: v, zone, clock }: { visit: DayVisit; zone: string; clock: number }) {
  const { t, pick, time } = useI18n();
  return (
    <section aria-labelledby={v.id} className="grid gap-4 rounded-xl border-2 border-primary bg-card p-5 md:grid-cols-[1fr_auto] md:items-end">
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <StateBadge state={v.state} />
          <Readiness visit={v} />
        </div>
        <h2 id={v.id} className="text-3xl max-[20rem]:text-[8.8vw]">
          {v.client ?? t('care.no_name')}
        </h2>
        <p className="tabular text-lg">
          {time(v.starts, zone)}–{time(v.ends, zone)}, {v.services.map(pick).join(', ')}
        </p>
        {v.stage && <StageNow stage={v.stage} clock={clock} />}
        <Preparation visit={v} zone={zone} />
      </div>
      <Button asChild size="lg" className="w-full md:w-auto">
        <Link to={`/team/care/${v.id}`}>{t(v.state === 'in_service' ? 'care.day.continue' : v.state === 'arrived' ? 'care.day.begin' : 'care.day.open')}</Link>
      </Button>
    </section>
  );
}

/** How long the running step still takes, readable while busy with someone else. */
function StageNow({ stage: s, clock }: { stage: NonNullable<DayVisit['stage']>; clock: number }) {
  const { t, pick } = useI18n();
  const left = s.plannedMinutes * 60 - elapsed(s, clock);
  const over = left < 0;
  return (
    <p className={cn('tabular text-lg font-bold', over && 'text-attention')}>
      {s.pausedAt !== null
        ? t('care.day.stage_paused', { stage: pick(s) })
        : t(over ? 'care.day.stage_over' : 'care.day.stage_left', { stage: pick(s), n: Math.ceil(Math.abs(left) / 60) })}
      {!s.handsOn && <span className="block text-base font-normal text-muted-foreground">{t('care.step.hands_free')}</span>}
    </p>
  );
}

/** What to know before the client sits down: the place, the clean-up after it, and what was asked or handed over. */
function Preparation({ visit: v, zone }: { visit: DayVisit; zone: string }) {
  const { t, time } = useI18n();
  const clean = v.buffer && v.state !== 'completed' ? t('care.day.buffer', { from: time(v.buffer.start, zone), to: time(v.buffer.end, zone) }) : '';
  return (
    <>
      {v.first && (
        <p className="flex items-center gap-2 font-bold">
          <Sparkles className="size-4 shrink-0" aria-hidden />
          {t('desk.first_visit')}
        </p>
      )}
      {v.expectedAt && <p className="tabular font-bold text-attention">{t('desk.expected_at', { time: time(v.expectedAt, zone) })}</p>}
      {v.units.length > 0 && <p className="text-muted-foreground">{v.units.join(', ')}</p>}
      {clean && <p className="tabular text-muted-foreground">{clean}</p>}
      {v.requestNote && <p className="max-w-prose break-words">{t('care.request', { note: v.requestNote })}</p>}
      {v.handover.map((h) => (
        <p key={h.note} className="max-w-prose break-words">
          {t('care.handover_from', { name: h.from ?? '', note: h.note })}
        </p>
      ))}
    </>
  );
}

function Readiness({ visit: v }: { visit: DayVisit }) {
  const { t } = useI18n();
  if (v.state === 'completed' || v.state === 'in_service') return v.offers > 0 ? <Badge tone="attention">{t('care.day.offer_open')}</Badge> : null;
  if (v.open.some((o) => o.status === 'deferred'))
    return (
      <Badge tone="destructive" icon={CircleAlert}>
        {t('care.check.deferred')}
      </Badge>
    );
  if (!v.ready)
    return (
      <Badge tone="attention" icon={CircleAlert}>
        {t(v.open.some((o) => o.status === 'pending') ? 'care.day.to_review' : 'care.day.forms_open')}
      </Badge>
    );
  return null;
}

function Row({ visit: v, zone }: { visit: DayVisit; zone: string }) {
  const { t, pick, time } = useI18n();
  return (
    <li>
      <Link to={`/team/care/${v.id}`} className="flex min-h-16 flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-secondary">
        <span className="tabular sm:w-28 shrink-0 whitespace-nowrap font-bold">
          {time(v.starts, zone)}–{time(v.ends, zone)}
        </span>
        <span className="min-w-0 flex-1 basis-40 max-sm:order-last max-sm:basis-full">
          <span className="block font-bold">{v.client ?? t('care.no_name')}</span>
          <span className="block text-muted-foreground">{v.services.map(pick).join(', ')}</span>
        </span>
        <span className="flex flex-wrap gap-2 max-sm:ml-auto max-sm:justify-end">
          <Readiness visit={v} />
          <StateBadge state={v.state} />
        </span>
      </Link>
      {(v.first || v.units.length > 0 || v.requestNote || v.handover.length > 0) && (
        <div className="grid gap-1 px-4 pb-3 sm:pl-36">
          <Preparation visit={v} zone={zone} />
        </div>
      )}
    </li>
  );
}
