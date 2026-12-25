import { addDays } from '@tbl/domain';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { DayStrip } from '@/components/day-strip';
import { Button, Failed, Field, Input, Loading, Note } from '@/components/ui';
import { TimeChoices } from '@/components/visits';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { type Availability, later, type Selection, useAvailability, useToday } from './data.ts';

/** Date and free start times for a selection, with the next free dates when a day is full. */
export function DateAndTime({
  selections,
  ready,
  date,
  start,
  onDate,
  onStart,
  onQuote,
}: {
  selections: Selection[];
  ready: boolean;
  date: string;
  start: number | null;
  onDate(d: string): void;
  onStart(s: number | null): void;
  onQuote(a: Availability | null): void;
}) {
  const { t, localDate, time } = useI18n();
  const b = useBranch();
  const today = useToday();
  const q = useAvailability(selections, date, ready);
  const data = ready ? q.data : undefined;
  useEffect(() => onQuote(data ?? null), [data, onQuote]);
  // Most visits are within the week, so it starts today and only follows a date outside it.
  const [week, setWeek] = useState(today);
  const from = date && (date < week || date > addDays(week, 6)) ? date : week;
  const move = (by: number) => {
    const to = later(addDays(from, by), today);
    setWeek(to);
    onDate(to);
  };
  const slots = data?.slots ?? [];
  const gone = start !== null && data && !slots.some((s) => s.start === start);
  return (
    <div className="grid gap-4">
      <div className="flex max-w-xl items-end justify-between gap-2">
        <Field label={t('common.date')} className="w-56 min-w-0">
          <Input type="date" required min={today} value={date} onChange={(e) => onDate(e.target.value)} />
        </Field>
        <div className="flex gap-2">
          <Button variant="outline" size="icon" aria-label={t('desk.previous_week')} disabled={from <= today} onClick={() => move(-7)}>
            <ChevronLeft aria-hidden />
          </Button>
          <Button variant="outline" size="icon" aria-label={t('desk.next_week')} onClick={() => move(7)}>
            <ChevronRight aria-hidden />
          </Button>
        </div>
      </div>
      <DayStrip
        label={t('booking.day')}
        days={Array.from({ length: 7 }, (_, i) => addDays(from, i))}
        value={date}
        onValue={(d) => {
          setWeek(from);
          onDate(d);
        }}
      />
      {!ready ? (
        <p className="text-muted-foreground">{t('desk.times_wait')}</p>
      ) : q.isPending ? (
        <Loading rows={1} />
      ) : q.error ? (
        <Failed error={q.error} onRetry={() => q.refetch()} />
      ) : slots.length ? (
        <>
          {gone && (
            <Note tone="attention" live>
              {t('desk.not_free', { time: time(start, b.timeZone) })}
            </Note>
          )}
          <TimeChoices label={t('desk.free_times')} starts={slots.map((s) => s.start)} zone={b.timeZone} value={start} onValue={onStart} />
        </>
      ) : (
        <Note live title={t('desk.day_full')}>
          {data?.next.length ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {data.next.map((d) => (
                <Button key={d} variant="outline" onClick={() => onDate(d)}>
                  {localDate(d)}
                </Button>
              ))}
            </div>
          ) : (
            t('desk.day_full_hint')
          )}
        </Note>
      )}
    </div>
  );
}

export function BackToCalendar({ date }: { date?: string }) {
  const { t } = useI18n();
  return (
    <Link className="mb-2 inline-flex min-h-11 items-center underline underline-offset-4" to={`/team/calendar${date ? `?date=${date}` : ''}`}>
      {t('desk.back_to_calendar')}
    </Link>
  );
}
