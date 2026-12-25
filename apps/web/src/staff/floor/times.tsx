import { useEffect } from 'react';
import { Link } from 'react-router';
import { Button, Failed, Field, Input, Loading, Note } from '@/components/ui';
import { TimeChoices } from '@/components/visits';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { type Availability, type Selection, useAvailability, useToday } from './data.ts';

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
  const slots = data?.slots ?? [];
  const gone = start !== null && data && !slots.some((s) => s.start === start);
  return (
    <div className="grid gap-4">
      <Field label={t('common.date')} className="max-w-56">
        <Input type="date" required min={today} value={date} onChange={(e) => onDate(e.target.value)} />
      </Field>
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
