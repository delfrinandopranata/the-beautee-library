import { addDays, toLocal } from '@tbl/domain';
import { TriangleAlert } from 'lucide-react';
import { STATE_ICON } from '@/components/visits';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { type Calendar, type CalendarVisit, hoursOn, useToday } from './data.ts';

/** Seven columns on a wide screen, seven short lists on a phone. */
export function Week({
  calendar: c,
  visits,
  from,
  onVisit,
  onDay,
}: {
  calendar: Calendar;
  visits: readonly CalendarVisit[];
  from: string;
  onVisit(id: string): void;
  onDay(date: string): void;
}) {
  const { t, time, localDate, pick } = useI18n();
  const { timeZone } = useBranch();
  const today = useToday();
  return (
    <section
      aria-label={t('desk.view.week')}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard
      tabIndex={0}
      className="overflow-x-auto rounded-xl border border-border bg-card"
    >
      <ol className="grid lg:grid-cols-7">
        {Array.from({ length: 7 }, (_, i) => addDays(from, i)).map((d) => {
          const list = visits.filter((v) => toLocal(v.starts, timeZone).date === d);
          const { closure, open } = hoursOn(c, d);
          return (
            <li key={d} className="min-w-0 border-b border-border p-2 last:border-b-0 lg:min-h-72 lg:border-b-0 lg:max-xl:px-1 lg:border-l lg:first:border-l-0">
              <button
                type="button"
                onClick={() => onDay(d)}
                className={cn(
                  'mb-1 flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-2 text-left hover:bg-secondary lg:min-h-14 lg:flex-col lg:items-start lg:justify-center lg:gap-0 lg:max-xl:px-1',
                  d === today && 'bg-secondary',
                )}
              >
                <span className="font-bold">{localDate(d)}</span>
                <span className="text-sm text-muted-foreground">
                  {closure || !open.length ? t('desk.closed') : list.length ? <span className="tabular">{t('desk.visits_count', { count: list.length })}</span> : ''}
                </span>
              </button>
              {closure && <p className="px-2 text-sm text-muted-foreground">{pick({ id: closure.reasonId, en: closure.reasonEn })}</p>}
              <ul>
                {list.map((v) => {
                  const Icon = STATE_ICON[v.state];
                  return (
                    <li key={v.id}>
                      <button
                        type="button"
                        data-visit={v.code}
                        onClick={() => onVisit(v.id)}
                        className="flex min-h-11 w-full items-center gap-x-2 rounded-md px-2 py-1 text-left hover:bg-secondary max-[20rem]:flex-wrap lg:flex-wrap lg:max-xl:px-1"
                      >
                        <span className="tabular font-bold">{time(v.starts, timeZone)}</span>
                        <span className="min-w-0 flex-1 break-words max-[20rem]:order-last max-[20rem]:basis-full lg:order-last lg:truncate lg:basis-full">
                          {v.client ?? v.code}
                        </span>
                        {v.attention ? (
                          <TriangleAlert className="size-4 shrink-0 text-attention max-[20rem]:ml-auto lg:ml-auto" aria-label={t('desk.needs_attention')} />
                        ) : (
                          <Icon className="size-4 shrink-0 text-muted-foreground max-[20rem]:ml-auto lg:ml-auto" aria-label={t(`visit.state.${v.state}`)} />
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
