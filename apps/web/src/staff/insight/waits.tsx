import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '@/components/chrome';
import { Empty, Facts, Loaded, Note } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { clock } from '../clients/campaign-form.tsx';
import { useOutlet } from '../clients/data.ts';
import { dayDate, WEEK } from './busy-week.tsx';
import { Bars } from './charts.tsx';
import { useFigures } from './format.ts';
import { PeriodPicker, usePeriod } from './period.tsx';

interface Part {
  /** An hour of the day, or a day of the week from Sunday. */
  key: number;
  visits: number;
  /** On average. */
  minutes: number;
}
interface Waits {
  asOf: number;
  /** With fewer visits than this an hour or a day is not named. */
  enough: number;
  /** Visits left out, because their times cannot be right. */
  odd: number;
  visits: number;
  minutes: number;
  long: number;
  late: number;
  hours: Part[];
  weekdays: Part[];
}

export default function WaitsPage() {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const period = usePeriod('month', ['month', 'last_month', 'quarter'], 92);
  const { from, to } = period.range;
  const q = useQuery({
    queryKey: ['waits', branch.id, from, to],
    queryFn: () => get<Waits>(at(`reports/waits?from=${from}&to=${to}`)),
    enabled: !period.problem,
  });
  return (
    <div className="max-w-4xl">
      <PageHeader title={t('insight.waits')} description={t('insight.waits_hint')} />
      <PeriodPicker period={period} />
      {!period.problem && <Loaded query={q}>{(d) => <Report d={d} />}</Loaded>}
    </div>
  );
}

function Report({ d }: { d: Waits }) {
  const { t, number, localDate } = useI18n();
  const { percent, moment } = useFigures();
  const minutes = (n: number) => t('common.minutes', { n: number(n) });
  const hourName = (h: number) => t('insight.waits_hour', { from: clock(h * 60), to: clock((h + 1) * 60) });
  const dayName = (n: number) => localDate(dayDate(n), 'weekday');
  const odd = d.odd > 0 && (
    <Note className="mb-6" title={t('insight.waits_odd', { n: number(d.odd) })}>
      {t('insight.waits_odd_hint')}
    </Note>
  );
  if (!d.visits)
    return (
      <>
        {odd}
        <Empty title={t('insight.waits_none')}>{t('insight.waits_none_hint')}</Empty>
      </>
    );
  const figures = [
    { key: 'average', label: t('insight.waits_average'), value: minutes(d.minutes), hint: t('insight.waits_of', { n: number(d.visits) }) },
    { key: 'long', label: t('insight.waits_long'), value: percent(d.long / d.visits), hint: t('insight.waits_visits', { n: number(d.long) }) },
    { key: 'late', label: t('insight.waits_late'), value: percent(d.late / d.visits), hint: t('insight.waits_late_hint') },
  ];
  /** Named only when it stands out from the others. */
  const worst = (list: Part[]) => {
    const [first, second] = list.filter((x) => x.visits >= d.enough).sort((a, b) => b.minutes - a.minutes);
    return first && second && first.minutes > second.minutes ? first : null;
  };
  const [hour, weekday] = [worst(d.hours), worst(d.weekdays)];
  const when = (name: string, x: Part) => t('insight.waits_when', { when: name, time: minutes(x.minutes) });
  const bars = (list: Part[], name: (key: number) => string) =>
    list.map((x) => ({ key: String(x.key), label: name(x.key), value: x.minutes, text: t('insight.waits_bar', { time: minutes(x.minutes), n: number(x.visits) }) }));
  return (
    <>
      <dl className="mb-8 grid grid-cols-1 gap-x-6 gap-y-5 min-[24rem]:grid-cols-2 @3xl:grid-cols-3">
        {figures.map((x) => (
          <div key={x.key}>
            <dt className="font-bold">{x.label}</dt>
            <dd className="tabular font-serif text-3xl">{x.value}</dd>
            <dd className="text-sm text-muted-foreground">{x.hint}</dd>
          </div>
        ))}
      </dl>
      {(hour || weekday) && (
        <section className="mb-8">
          <h2 className="mb-3">{t('insight.waits_worst')}</h2>
          <Facts
            items={[
              ...(hour ? [{ key: 'hour', label: t('insight.waits_by_hour'), value: when(hourName(hour.key), hour) }] : []),
              ...(weekday ? [{ key: 'day', label: t('insight.waits_by_day'), value: when(dayName(weekday.key), weekday) }] : []),
            ]}
          />
          <p className="mt-2 text-sm text-muted-foreground">{t('insight.waits_few', { n: d.enough })}</p>
        </section>
      )}
      <Bars title={t('insight.waits_by_hour')} valueHead={t('insight.waits_average')} format={minutes} rows={bars(d.hours, hourName)} />
      <Bars
        title={t('insight.waits_by_day')}
        valueHead={t('insight.waits_average')}
        format={minutes}
        rows={bars(
          WEEK.flatMap((n) => d.weekdays.find((x) => x.key === n) ?? []),
          dayName,
        )}
      />
      {odd}
      <p className="text-sm text-muted-foreground">{t('insight.as_of', { time: moment(d.asOf) })}</p>
    </>
  );
}
