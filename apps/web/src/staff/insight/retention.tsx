import { useQuery } from '@tanstack/react-query';
import { isKey } from '@tbl/i18n';
import { PageHeader } from '@/components/chrome';
import { Empty, Facts, Loaded, Table } from '@/components/ui';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useOutlet } from '../clients/data.ts';
import { Section } from '../stock/parts.tsx';
import { Bars, Definitions } from './charts.tsx';
import { useFigures } from './format.ts';
import { PeriodPicker, usePeriod } from './period.tsx';

interface Return {
  days: number;
  observed: number;
  returned: number | null;
  rate: number | null;
  small: boolean;
}
interface Retention {
  asOf: number;
  smallGroup: number;
  firstVisits: number;
  returns: Return[];
  cohorts: { month: string; size: number; returns: Return[] }[];
  sources: { source: string; size: number; returns: Return[] }[];
  rebooking: { eligible: number; booked: number; rate: number | null };
  services: { id: string; name: Bilingual; clients: number; again: number | null; rate: number | null }[];
  channels: { source: string; bookings: number; completed: number }[];
}
const DEFINED = ['return', 'mature', 'rebooking', 'repeat', 'small'] as const;

export default function RetentionPage() {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const period = usePeriod('half', ['quarter', 'half', 'year'], 366);
  const { from, to } = period.range;
  const q = useQuery({
    queryKey: ['retention', branch.id, from, to],
    queryFn: () => get<Retention>(at(`reports/retention?from=${from}&to=${to}`)),
    enabled: !period.problem,
  });
  return (
    <div className="max-w-4xl">
      <PageHeader title={t('insight.retention')} description={t('insight.retention_hint')} />
      <PeriodPicker period={period} />
      {!period.problem && <Loaded query={q}>{(d) => <Report d={d} />}</Loaded>}
    </div>
  );
}

function Report({ d }: { d: Retention }) {
  const { t, number, pick, locale } = useI18n();
  const { percent, moment } = useFigures();
  const source = (s: string) => {
    const key = `insight.source.${s}`;
    return isKey(key) ? t(key) : s || t('insight.source.unknown');
  };
  const month = (m: string) =>
    new Intl.DateTimeFormat(locale === 'en' ? 'en-ID' : 'id-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${m}-01T00:00:00Z`));
  const cell = (r: Return) =>
    r.small
      ? t('insight.too_few')
      : r.observed === 0
        ? t('insight.not_yet')
        : t('insight.count_of', { n: number(r.returned ?? 0), of: number(r.observed), share: percent(r.rate) });
  const none = (r: { small: boolean; observed: number }) => (r.small ? t('insight.too_few') : t('insight.not_yet'));
  if (!d.firstVisits && !d.channels.length) return <Empty title={t('insight.retention_none')}>{t('insight.retention_none_hint')}</Empty>;
  return (
    <>
      <Bars
        title={t('insight.returns')}
        hint={t('insight.returns_hint', { n: number(d.firstVisits) })}
        valueHead={t('insight.came_back')}
        max={1}
        format={percent}
        rows={d.returns.map((r) => ({
          key: String(r.days),
          label: t('insight.within', { n: r.days }),
          value: r.rate,
          missing: none(r),
          ...(r.rate === null ? {} : { text: cell(r) }),
        }))}
      />
      {d.cohorts.length > 0 && (
        <Section title={t('insight.cohorts')} hint={t('insight.cohorts_hint')}>
          <Table
            caption={t('insight.cohorts')}
            head={[
              { key: 'm', label: t('insight.first_month') },
              { key: 'n', label: t('insight.new_clients'), align: 'right' },
              ...d.returns.map((r) => ({ key: String(r.days), label: t('insight.within', { n: r.days }), align: 'right' as const })),
            ]}
          >
            {d.cohorts.map((c) => (
              <tr key={c.month}>
                <th scope="row">{month(c.month)}</th>
                <td className="tabular text-right">{number(c.size)}</td>
                {c.returns.map((r) => (
                  <td key={r.days} className="tabular text-right">
                    {cell(r)}
                  </td>
                ))}
              </tr>
            ))}
          </Table>
        </Section>
      )}
      <Section title={t('insight.term.rebooking')} hint={t('insight.def.rebooking')}>
        <Facts
          items={[
            {
              key: 'r',
              label: t('insight.booked_again'),
              value: d.rebooking.eligible
                ? t('insight.count_of', { n: number(d.rebooking.booked), of: number(d.rebooking.eligible), share: percent(d.rebooking.rate) })
                : t('common.unavailable'),
            },
          ]}
        />
      </Section>
      {d.services.length > 0 && (
        <Bars
          title={t('insight.repeat')}
          hint={t('insight.def.repeat')}
          valueHead={t('insight.had_before')}
          max={1}
          format={percent}
          rows={d.services.map((s) => ({
            key: s.id,
            label: pick(s.name),
            value: s.rate,
            missing: t('insight.too_few'),
            ...(s.rate === null ? {} : { text: t('insight.count_of', { n: number(s.again ?? 0), of: number(s.clients), share: percent(s.rate) }) }),
          }))}
        />
      )}
      {d.channels.length > 0 && (
        <Section title={t('insight.channels')} hint={t('insight.channels_hint')}>
          <Table
            caption={t('insight.channels')}
            head={[
              { key: 's', label: t('insight.source') },
              { key: 'b', label: t('insight.kind.bookings'), align: 'right' },
              { key: 'c', label: t('insight.kind.completed'), align: 'right' },
            ]}
          >
            {d.channels.map((c) => (
              <tr key={c.source}>
                <th scope="row">{source(c.source)}</th>
                <td className="tabular text-right">{number(c.bookings)}</td>
                <td className="tabular text-right">{number(c.completed)}</td>
              </tr>
            ))}
          </Table>
        </Section>
      )}
      {d.sources.length > 0 && (
        <Section title={t('insight.sources')} hint={t('insight.sources_hint')}>
          <Table
            caption={t('insight.sources')}
            head={[
              { key: 's', label: t('insight.source') },
              { key: 'n', label: t('insight.new_clients'), align: 'right' },
              { key: 'r', label: t('insight.within', { n: 60 }), align: 'right' },
            ]}
          >
            {d.sources.map((s) => (
              <tr key={s.source}>
                <th scope="row">{source(s.source)}</th>
                <td className="tabular text-right">{number(s.size)}</td>
                <td className="tabular text-right">{s.returns[0] ? cell(s.returns[0]) : ''}</td>
              </tr>
            ))}
          </Table>
        </Section>
      )}
      <Definitions items={DEFINED.map((k) => ({ term: t(`insight.term.${k}`), text: t(`insight.def.${k}`, { n: d.smallGroup }) }))} />
      <p className="text-sm text-muted-foreground">{t('insight.as_of', { time: moment(d.asOf) })}</p>
    </>
  );
}
