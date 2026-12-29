import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '@/components/chrome';
import { Empty, Loaded } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { Section } from '../stock/parts.tsx';
import { Bars } from './charts.tsx';
import { useFigures } from './format.ts';
import { PeriodPicker, usePeriod } from './period.tsx';
import { WideTable } from './wide-table.tsx';

interface Compared {
  id: string;
  name: string;
  open: boolean;
  net: number;
  before: number;
  visits: number;
  /** Only for whoever may see margins at that outlet. */
  result: number | null;
}

export default function OutletsPage() {
  const { t } = useI18n();
  const period = usePeriod('month', ['week', 'month', 'last_month', 'quarter', 'year'], 366);
  const { from, to } = period.range;
  const q = useQuery({
    queryKey: ['outlets-report', from, to],
    queryFn: () => get<{ asOf: number; outlets: Compared[] }>(`/v1/reports/outlets?from=${from}&to=${to}`),
    enabled: !period.problem,
  });
  return (
    <div className="max-w-5xl">
      <PageHeader title={t('insight.compare')} description={t('insight.compare_hint')} />
      <PeriodPicker period={period} />
      {!period.problem && (
        <Loaded query={q}>
          {(d) => (d.outlets.length > 1 ? <Report outlets={d.outlets} asOf={d.asOf} /> : <Empty title={t('insight.compare_one')}>{t('insight.compare_one_hint')}</Empty>)}
        </Loaded>
      )}
    </div>
  );
}

function Report({ outlets, asOf }: { outlets: Compared[]; asOf: number }) {
  const { t, money, number } = useI18n();
  const { percent, moment } = useFigures();
  const rows = [...outlets].sort((a, b) => b.net - a.net);
  const sum = (of: (o: Compared) => number) => rows.reduce((n, o) => n + of(o), 0);
  const net = sum((o) => o.net);
  const results = rows.some((o) => o.result !== null);
  // Left empty without sales before, because "none" would read as no change.
  const change = (now: number, was: number) => (was > 0 ? `${now >= was ? '+' : '−'}${number(Math.abs(Math.round((now / was - 1) * 100)))}%` : undefined);
  const name = (o: Compared) => (o.open ? o.name : t('insight.compare_closed', { name: o.name }));
  return (
    <>
      <Bars
        title={t('insight.kind.net')}
        valueHead={t('insight.kind.net')}
        legend={{ value: t('insight.kind.net'), against: t('insight.period_before') }}
        format={money}
        rows={rows.map((o) => ({ key: o.id, label: name(o), value: o.net, against: o.before }))}
      />
      <Section title={t('insight.compare_figures')}>
        <WideTable
          caption={t('insight.compare_figures')}
          name={t('insight.compare_outlet')}
          lead="net"
          columns={[
            { key: 'visits', label: t('insight.months_visits') },
            { key: 'net', label: t('insight.kind.net') },
            { key: 'share', label: t('insight.share') },
            { key: 'before', label: t('insight.period_before') },
            { key: 'change', label: t('insight.months_change') },
            ...(results ? [{ key: 'result', label: t('insight.kind.result') }] : []),
          ]}
          rows={[
            ...rows.map((o) => ({
              key: o.id,
              title: name(o),
              cells: {
                visits: number(o.visits),
                net: money(o.net),
                share: percent(net > 0 && o.net >= 0 ? o.net / net : null),
                before: money(o.before),
                change: change(o.net, o.before),
                ...(results && { result: o.result === null ? undefined : money(o.result) }),
              },
            })),
            {
              key: 'total',
              title: t('common.total'),
              total: true,
              cells: {
                visits: number(sum((o) => o.visits)),
                net: money(net),
                before: money(sum((o) => o.before)),
                change: change(
                  net,
                  sum((o) => o.before),
                ),
                // Without every outlet's result the sum would mislead.
                ...(rows.every((o) => o.result !== null) && { result: money(sum((o) => o.result ?? 0)) }),
              },
            },
          ]}
        />
      </Section>
      <p className="text-sm text-muted-foreground">{t('insight.as_of', { time: moment(asOf) })}</p>
    </>
  );
}
