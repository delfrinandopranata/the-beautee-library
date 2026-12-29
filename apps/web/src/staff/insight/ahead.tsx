import { useQuery } from '@tanstack/react-query';
import { addDays, weekday } from '@tbl/domain';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Empty, Loaded } from '@/components/ui';
import { get } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { useOutlet } from '../clients/data.ts';
import { LinkRow, List, Section } from '../stock/parts.tsx';
import { shade } from './busy-week.tsx';
import { Bars } from './charts.tsx';
import { useFigures } from './format.ts';

interface Day {
  date: string;
  closed: boolean;
  /** Minutes from now on. */
  staffed: number;
  booked: number;
  visits: number;
  /** Only for whoever may see sales. */
  value: { low: number; high: number } | null;
}
interface Ahead {
  asOf: number;
  today: string;
  days: Day[];
}
const mondayOf = (date: string) => addDays(date, -((weekday(date) + 6) % 7));
const sum = (days: Day[], of: (d: Day) => number) => days.reduce((n, d) => n + of(d), 0);
const free = (d: Day) => d.staffed - d.booked;

export default function AheadPage() {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const q = useQuery({ queryKey: ['ahead', branch.id], queryFn: () => get<Ahead>(at('reports/ahead')) });
  return (
    <div className="@container max-w-4xl">
      <PageHeader title={t('insight.ahead')} description={t('insight.ahead_hint', { outlet: branch.name })} />
      <Loaded query={q}>
        {(d) =>
          d.days.some((x) => x.staffed > 0 || x.visits > 0) ? (
            <Report d={d} />
          ) : (
            <Empty
              title={t('insight.ahead_none')}
              action={
                <Link className="inline-flex min-h-11 items-center underline underline-offset-4" to="/team/roster">
                  {t('insight.ahead_roster')}
                </Link>
              }
            >
              {t('insight.ahead_none_hint')}
            </Empty>
          )
        }
      </Loaded>
    </div>
  );
}

function Report({ d }: { d: Ahead }) {
  const { t, number, priceRange, localDate } = useI18n();
  const { percent, hours, moment } = useFigures();
  const share = (days: Day[]) => {
    const staffed = sum(days, (x) => x.staffed);
    return percent(staffed > 0 ? sum(days, (x) => x.booked) / staffed : null);
  };
  const weeks = [...new Set(d.days.map((x) => mondayOf(x.date)))].map((monday) => ({ monday, days: d.days.filter((x) => mondayOf(x.date) === monday) }));
  // Less than an hour free is no day to fill, and before the first booking naming five days would be chance.
  const quiet = d.days
    .filter((x) => free(x) >= 60 && d.days.some((y) => y.booked > 0))
    .sort((a, b) => free(b) - free(a) || (a.date < b.date ? -1 : 1))
    .slice(0, 5);
  const valued = d.days.every((x) => x.value !== null);
  return (
    <>
      <dl className="mb-8 grid grid-cols-1 gap-x-6 gap-y-5 min-[20rem]:grid-cols-2 @3xl:grid-cols-3">
        {[
          { key: '7', label: t('insight.ahead_seven'), days: d.days.slice(0, 7) },
          { key: '28', label: t('insight.ahead_all'), days: d.days },
        ].map((x) => (
          <div key={x.key}>
            <dt className="font-bold">{x.label}</dt>
            <dd className="tabular font-serif text-3xl">{share(x.days)}</dd>
            <dd className="text-sm text-muted-foreground">{t('insight.ahead_free', { hours: hours(sum(x.days, free)) })}</dd>
          </div>
        ))}
        <div>
          <dt className="font-bold">{t('insight.ahead_visits')}</dt>
          <dd className="tabular font-serif text-3xl">{number(sum(d.days, (x) => x.visits))}</dd>
        </div>
        {/* A line of its own, because an amount in rupiah does not fit half a phone. */}
        {valued && (
          <div className="col-span-full">
            <dt className="font-bold">{t('insight.ahead_value')}</dt>
            <dd className="tabular font-serif text-3xl">
              {priceRange(
                sum(d.days, (x) => x.value?.low ?? 0),
                sum(d.days, (x) => x.value?.high ?? 0),
              )}
            </dd>
            <dd className="text-sm text-muted-foreground">{t('insight.ahead_value_hint')}</dd>
          </div>
        )}
      </dl>
      <Section title={t('insight.ahead_grid')} hint={t('insight.ahead_grid_hint')}>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: with large text the week is wider than the screen, and the keyboard must reach the rest */}
        <section aria-label={t('insight.ahead_grid')} tabIndex={0} className="overflow-x-auto rounded-xl border border-border bg-card p-2 sm:p-4">
          <table className="tabular w-full min-w-[17rem] table-fixed border-separate border-spacing-0.5 text-center text-sm">
            <caption className="sr-only">{t('insight.ahead_grid')}</caption>
            <thead className="text-muted-foreground">
              <tr>
                {Array.from({ length: 7 }, (_, i) => addDays(weeks[0]?.monday ?? d.today, i)).map((date) => (
                  <th key={date} scope="col" className="whitespace-nowrap pb-1 font-normal">
                    {localDate(date, 'dayname')}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {weeks.map((w) => (
                <tr key={w.monday}>
                  {Array.from({ length: 7 }, (_, i) => addDays(w.monday, i)).map((date) => {
                    const x = w.days.find((y) => y.date === date);
                    return x ? <Cell key={date} day={x} first={date === d.today} /> : <td key={date} />;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </Section>
      {quiet.length > 0 && (
        <Section title={t('insight.ahead_quiet')} hint={t('insight.ahead_quiet_hint')}>
          <List label={t('insight.ahead_quiet')}>
            {quiet.map((x) => (
              <LinkRow
                key={x.date}
                to={`/team/calendar?view=day&date=${x.date}`}
                title={localDate(x.date, 'medium')}
                detail={t('insight.ahead_day', { share: percent(x.booked / x.staffed), visits: number(x.visits) })}
                amount={t('insight.ahead_left', { hours: hours(free(x)) })}
              />
            ))}
          </List>
        </Section>
      )}
      <Bars
        title={t('insight.ahead_weeks')}
        valueHead={t('insight.booked')}
        legend={{ value: t('insight.booked'), against: t('insight.staffed') }}
        format={hours}
        rows={weeks.map((w) => {
          const first = w.days[0]?.date ?? w.monday;
          const staffed = sum(w.days, (x) => x.staffed);
          const booked = sum(w.days, (x) => x.booked);
          return {
            key: w.monday,
            label:
              w.days.length > 1 ? t('insight.ahead_span', { from: localDate(first, 'short'), to: localDate(w.days.at(-1)?.date ?? first, 'short') }) : localDate(first, 'short'),
            value: booked,
            against: staffed,
            text: t('insight.of', { part: hours(booked), whole: hours(staffed) }),
          };
        })}
      />
      <p className="text-sm text-muted-foreground">{t('insight.as_of', { time: moment(d.asOf) })}</p>
    </>
  );
}

/** One day: its date above and how full it is below. The number says the same as the shade. */
function Cell({ day, first }: { day: Day; first: boolean }) {
  const { t, number, localDate } = useI18n();
  const off = day.staffed === 0;
  const full = off ? 0 : day.booked / day.staffed;
  return (
    <td className={cn('h-14 rounded-sm align-middle', !off && shade(full))}>
      <span aria-hidden className={cn('block whitespace-nowrap text-xs', (off || full < 0.75) && 'text-muted-foreground')}>
        {first || day.date.endsWith('-01') ? localDate(day.date, 'short') : Number(day.date.slice(8))}
      </span>
      <span className="sr-only">{localDate(day.date, 'medium')}: </span>
      {off ? (
        <>
          <span aria-hidden className="text-muted-foreground">
            –
          </span>
          <span className="sr-only">{t(day.closed ? 'insight.ahead_closed' : 'insight.ahead_off')}</span>
        </>
      ) : (
        <span className="font-bold">{number(Math.round(full * 100))}</span>
      )}
    </td>
  );
}
