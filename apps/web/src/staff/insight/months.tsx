import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '@/components/chrome';
import { Empty, Loaded } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useOutlet } from '../clients/data.ts';
import { Section } from '../stock/parts.tsx';
import { Change } from './change.tsx';
import { Bars } from './charts.tsx';
import { useFigures } from './format.ts';
import { WideTable } from './wide-table.tsx';

interface Side {
  net: number;
  visits: number;
  /** Only for whoever may see margins. */
  result: number | null;
}
interface Months {
  asOf: number;
  today: string;
  months: { month: string; now: Side | null; before: { net: number } | null }[];
}
interface Known {
  month: string;
  now: Side;
  before: { net: number } | null;
}

export default function MonthsPage() {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  // Two years of sales are a lot to read, and past months hardly change.
  const q = useQuery({ queryKey: ['months', branch.id], queryFn: () => get<Months>(at('reports/months')), staleTime: 3_600_000 });
  return (
    <div className="@container max-w-5xl">
      <PageHeader title={t('insight.months')} description={t('insight.months_hint', { outlet: branch.name })} />
      <Loaded query={q}>
        {(d) => {
          const known = d.months.filter((m): m is Known => m.now !== null);
          return known.length ? <Report d={d} known={known} /> : <Empty title={t('insight.no_sales')}>{t('insight.months_none')}</Empty>;
        }}
      </Loaded>
    </div>
  );
}

function Report({ d, known }: { d: Months; known: Known[] }) {
  const { t, money, number } = useI18n();
  const { month, moment } = useFigures();
  const running = d.today.slice(0, 7);
  const name = (m: string) => (m === running ? t('insight.months_so_far', { month: month(m) }) : month(m));
  // Only months that were on record in both years can be compared.
  const pairs = known.filter((m) => m.before !== null);
  const sum = (list: Known[], of: (m: Known) => number) => list.reduce((n, m) => n + of(m), 0);
  const whole = known.filter((m) => m.month !== running);
  const best = whole.length > 1 ? whole.reduce((a, m) => (m.now.net > a.now.net ? m : a)) : null;
  const results = known.every((m) => m.now.result !== null);
  const difference = (m: Known) =>
    m.before && m.before.net > 0 ? `${m.now.net >= m.before.net ? '+' : '−'}${number(Math.abs(Math.round((m.now.net / m.before.net - 1) * 100)))}%` : t('common.none');
  return (
    <>
      <dl className="mb-8 grid gap-x-8 gap-y-5 @2xl:grid-cols-3">
        <div>
          <dt className="font-bold">{t('insight.months_sum', { n: known.length })}</dt>
          <dd className="tabular font-serif text-3xl">{money(sum(known, (m) => m.now.net))}</dd>
          <dd className="text-sm text-muted-foreground">{t('insight.months_at', { time: moment(d.asOf) })}</dd>
        </div>
        {pairs.length > 0 && (
          <div>
            <dt className="font-bold">{t('insight.months_against', { n: pairs.length })}</dt>
            <dd className="tabular font-serif text-3xl">{money(sum(pairs, (m) => m.now.net))}</dd>
            <dd className="text-sm text-muted-foreground">
              <Change now={sum(pairs, (m) => m.now.net)} was={sum(pairs, (m) => m.before?.net ?? 0)} amount />
            </dd>
          </div>
        )}
        {best && best.now.net > 0 && (
          <div>
            <dt className="font-bold">{t('insight.months_best')}</dt>
            <dd className="font-serif text-3xl">{month(best.month)}</dd>
            <dd className="tabular text-sm text-muted-foreground">{money(best.now.net)}</dd>
          </div>
        )}
      </dl>
      <Bars
        title={t('insight.kind.net')}
        hint={pairs.length > 0 ? t('insight.months_same_days') : undefined}
        valueHead={t('insight.kind.net')}
        legend={pairs.length > 0 ? { value: t('insight.kind.net'), against: t('insight.months_before') } : undefined}
        format={money}
        rows={known.map((m) => ({ key: m.month, label: name(m.month), value: m.now.net, against: m.before?.net }))}
      />
      <Section title={t('insight.months_figures')}>
        <WideTable
          caption={t('insight.months_figures')}
          name={t('insight.months_month')}
          lead="net"
          columns={[
            { key: 'visits', label: t('insight.months_visits') },
            { key: 'net', label: t('insight.kind.net') },
            ...(pairs.length > 0
              ? [
                  { key: 'before', label: t('insight.months_before') },
                  { key: 'change', label: t('insight.months_change') },
                ]
              : []),
            ...(results ? [{ key: 'result', label: t('insight.kind.result') }] : []),
          ]}
          rows={[
            ...[...known].reverse().map((m) => ({
              key: m.month,
              title: name(m.month),
              cells: {
                visits: number(m.now.visits),
                net: money(m.now.net),
                before: m.before ? money(m.before.net) : t('common.none'),
                change: difference(m),
                result: money(m.now.result ?? 0),
              },
              quiet: m.before ? [] : ['before', 'change'],
            })),
            {
              key: 'total',
              title: t('common.total'),
              total: true,
              cells: {
                visits: number(sum(known, (m) => m.now.visits)),
                net: money(sum(known, (m) => m.now.net)),
                ...(results && { result: money(sum(known, (m) => m.now.result ?? 0)) }),
              },
            },
          ]}
        />
      </Section>
    </>
  );
}
