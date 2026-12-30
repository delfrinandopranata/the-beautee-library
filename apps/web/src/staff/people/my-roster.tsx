import { useQuery } from '@tanstack/react-query';
import { addDays } from '@tbl/domain';
import { CalendarPlus } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Badge, Button, Failed, Loaded, Note } from '@/components/ui';
import { get } from '@/lib/api';
import { dateOr } from '@/lib/dates';
import { addToCalendar } from '@/lib/device';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { List, Row, Section, useToday } from '../stock/parts.tsx';
import { AskCover } from './covers.tsx';
import { type Entry, monday, useHours, WeekNav } from './parts.tsx';
import { Wishes } from './wishes.tsx';

export interface MyDay {
  date: string;
  leave: 'requested' | 'approved' | null;
  /** You would rather be off. */
  wish: boolean;
  /** The hours in each outlet. `branch` is empty for the outlet the person is in now. */
  shifts: { branch: string | null; closed: boolean; changed: boolean; entries: Entry[] }[];
}

/** Hands the shifts of four weeks to the calendar app of this device. */
function ToCalendar({ from, children }: { from: string; children?: ReactNode }) {
  const { t, localDate } = useI18n();
  const branch = useBranch();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<unknown>(null);
  const [said, setSaid] = useState<'sent' | 'none' | 'refused' | null>(null);
  const add = async () => {
    setBusy(true);
    setFailed(null);
    setSaid(null);
    try {
      const file = await get<{ shifts: number; name: string; ics: string }>(`/v1/branches/${branch.id}/my-roster/calendar?from=${from}`);
      setSaid(file.shifts === 0 ? 'none' : addToCalendar(file) ? 'sent' : 'refused');
    } catch (e) {
      setFailed(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-4 grid justify-items-start gap-3">
      <div className="flex flex-wrap gap-3">
        <Button variant="outline" busy={busy} onClick={add}>
          <CalendarPlus aria-hidden /> {t('people.shifts_calendar')}
        </Button>
        {children}
      </div>
      <div role="status" className="empty:absolute">
        {said && (
          <Note tone={said === 'sent' ? 'success' : 'attention'} title={t(`people.shifts_${said}`)}>
            {t(said === 'sent' ? 'people.shifts_sent_hint' : 'people.shifts_span', { from: localDate(from, 'short'), to: localDate(addDays(from, 27), 'short') })}
          </Note>
        )}
      </div>
      {failed !== null && <Failed error={failed} />}
    </div>
  );
}

/** The hours someone is planned for, week by week, in every outlet they work in. */
export function MyRoster() {
  const { t, localDate } = useI18n();
  const { hours, span } = useHours();
  const branch = useBranch();
  const today = useToday();
  // The week stands in the address, so that a notice about new hours leads to it.
  const [params, setParams] = useSearchParams();
  const from = monday(dateOr(params.get('week'), today));
  const setFrom = (week: string) => setParams(week === monday(today) ? {} : { week }, { replace: true, preventScrollReset: true });
  const query = useQuery({
    queryKey: ['my-roster', branch.id, from],
    queryFn: () => get<{ days: MyDay[]; planned: number }>(`/v1/branches/${branch.id}/my-roster?from=${from}`),
  });
  return (
    <Section title={t('people.my_shifts')} hint={query.data ? t('people.my_shifts_total', { hours: hours(query.data.planned) }) : undefined}>
      <WeekNav as="h3" from={from} onFrom={setFrom} />
      <Loaded query={query}>
        {({ days }) => (
          <List label={t('people.my_shifts')}>
            {days.map((d) => {
              const on = d.leave === 'approved' ? [] : d.shifts.filter((s) => !s.closed);
              const work = on.flatMap((s) => s.entries.filter((e) => e.kind === 'work').map((e) => ({ ...e, branch: s.branch })));
              const other = on.flatMap((s) => s.entries.filter((e) => e.kind === 'break' || e.kind === 'training'));
              const notes = [
                ...other.map((e) => t(`people.span.${e.kind === 'break' ? 'break' : 'training'}`, { span: span(e) })),
                ...(d.leave === 'requested' ? [t('people.leave_asked')] : []),
                ...(d.wish && d.leave !== 'approved' ? [t('people.wish')] : []),
                ...(d.leave !== 'approved' && d.shifts.some((s) => s.changed) ? [t('people.this_day_only')] : []),
              ];
              return (
                <Row
                  key={d.date}
                  title={
                    <span className="inline-flex flex-wrap items-center gap-2">
                      {localDate(d.date)}
                      {d.date === today && <Badge>{t('common.today')}</Badge>}
                    </span>
                  }
                  detail={
                    notes.length > 0 &&
                    notes.map((n) => (
                      <span key={n} className="tabular block">
                        {n}
                      </span>
                    ))
                  }
                  end={
                    work.length > 0 ? (
                      <span className="tabular text-right">
                        {work.map((e) => (
                          <span key={`${e.branch}${e.starts}`} className="block">
                            <strong>{span(e)}</strong>
                            {e.branch && <span className="block text-sm text-muted-foreground">{e.branch}</span>}
                          </span>
                        ))}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">
                        {t(
                          d.leave === 'approved'
                            ? 'people.on_leave'
                            : d.shifts.some((s) => s.closed && s.entries.some((e) => e.kind === 'work'))
                              ? 'people.closed'
                              : 'people.day_off',
                        )}
                      </span>
                    )
                  }
                />
              );
            })}
          </List>
        )}
      </Loaded>
      <ToCalendar key={from} from={from}>
        {query.data && <AskCover days={query.data.days} />}
        {query.data && <Wishes from={from} days={query.data.days} />}
      </ToCalendar>
    </Section>
  );
}
