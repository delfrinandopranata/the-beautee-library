import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '@/components/chrome';
import { Empty, Loaded, Note } from '@/components/ui';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useOutlet } from '../clients/data.ts';
import { LinkRow, List, Section } from '../stock/parts.tsx';
import { Bars } from './charts.tsx';
import { useFigures } from './format.ts';
import { PeriodPicker, usePeriod } from './period.tsx';
import { WideTable } from './wide-table.tsx';

interface Service {
  id: string;
  name: Bilingual;
  treatments: number;
  /** Minutes, on average. */
  planned: number;
  took: number;
  /** Treatments that took over ten minutes longer than planned. */
  over: number;
}
interface Durations {
  asOf: number;
  enough: number;
  /** Treatments left out, because their times cannot be right. */
  odd: number;
  services: Service[];
}
const late = (s: Service) => s.took - s.planned;

export default function DurationsPage() {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const period = usePeriod('quarter', ['month', 'last_month', 'quarter'], 92);
  const { from, to } = period.range;
  const q = useQuery({
    queryKey: ['durations', branch.id, from, to],
    queryFn: () => get<Durations>(at(`reports/durations?from=${from}&to=${to}`)),
    enabled: !period.problem,
  });
  return (
    <div className="max-w-4xl">
      <PageHeader title={t('insight.durations')} description={t('insight.durations_hint')} />
      <PeriodPicker period={period} />
      {!period.problem && <Loaded query={q}>{(d) => <Report d={d} />}</Loaded>}
    </div>
  );
}

function Report({ d }: { d: Durations }) {
  const { t, number, pick } = useI18n();
  const { moment } = useFigures();
  const minutes = (n: number) => t('common.minutes', { n: number(n) });
  const difference = (s: Service) =>
    late(s) === 0 ? t('insight.durations_same') : t(late(s) > 0 ? 'insight.durations_longer' : 'insight.durations_shorter', { time: minutes(Math.abs(late(s))) });
  const known = d.services.filter((s) => s.treatments >= d.enough);
  const change = known.filter((s) => Math.abs(late(s)) >= 5).sort((a, b) => Math.abs(late(b)) - Math.abs(late(a)) || b.treatments - a.treatments);
  const odd = d.odd > 0 && (
    <Note className="mb-6" title={t('insight.durations_odd', { n: number(d.odd) })}>
      {t('insight.durations_odd_hint')}
    </Note>
  );
  if (!d.services.length)
    return (
      <>
        {odd}
        <Empty title={t('insight.durations_none')}>{t('insight.durations_none_hint')}</Empty>
      </>
    );
  return (
    <>
      <Section title={t('insight.durations_change')} hint={t('insight.durations_change_hint', { n: d.enough })}>
        {change.length ? (
          <List label={t('insight.durations_change')}>
            {change.map((s) => (
              <LinkRow
                key={s.id}
                to={`/team/services/${s.id}`}
                title={pick(s.name)}
                detail={t('insight.durations_detail', { planned: minutes(s.planned), took: minutes(s.took), n: number(s.treatments) })}
                amount={difference(s)}
              />
            ))}
          </List>
        ) : (
          <p className="text-muted-foreground">{t(known.length ? 'insight.durations_fine' : 'insight.durations_few', { n: d.enough })}</p>
        )}
      </Section>
      {known.length > 0 && (
        <Bars
          title={t('insight.durations_chart')}
          valueHead={t('insight.durations_took')}
          legend={{ value: t('insight.durations_took'), against: t('insight.durations_planned') }}
          format={minutes}
          rows={known.map((s) => ({
            key: s.id,
            label: pick(s.name),
            value: s.took,
            against: s.planned,
            text: t('insight.durations_of', { took: minutes(s.took), planned: minutes(s.planned) }),
          }))}
        />
      )}
      <Section title={t('insight.durations_figures')}>
        <WideTable
          caption={t('insight.durations_figures')}
          name={t('insight.durations_service')}
          lead="took"
          columns={[
            { key: 'n', label: t('insight.durations_treatments') },
            { key: 'planned', label: t('insight.durations_planned') },
            { key: 'took', label: t('insight.durations_took') },
            { key: 'over', label: t('insight.durations_over') },
          ]}
          rows={d.services.map((s) => ({
            key: s.id,
            title: pick(s.name),
            cells: { n: number(s.treatments), planned: minutes(s.planned), took: minutes(s.took), over: number(s.over) },
          }))}
        />
      </Section>
      {odd}
      <p className="text-sm text-muted-foreground">{t('insight.as_of', { time: moment(d.asOf) })}</p>
    </>
  );
}
