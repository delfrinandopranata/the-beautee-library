import { useQuery } from '@tanstack/react-query';
import type { FoundBy } from '@tbl/domain';
import { PageHeader } from '@/components/chrome';
import { Empty, Facts, Loaded } from '@/components/ui';
import { get } from '@/lib/api';
import { type Bilingual, isKey, useI18n } from '@/lib/i18n';
import { useOutlet } from '../clients/data.ts';
import { Section } from '../stock/parts.tsx';
import { Bars, Definitions } from './charts.tsx';
import { useFigures } from './format.ts';
import { PeriodPicker, usePeriod } from './period.tsx';
import { WideTable } from './wide-table.tsx';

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
  found: { found: FoundBy | 'unsaid'; size: number; returns: Return[] }[];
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
          <WideTable
            caption={t('insight.cohorts')}
            name={t('insight.first_month')}
            lead="new"
            columns={[{ key: 'new', label: t('insight.new_clients') }, ...d.returns.map((r) => ({ key: String(r.days), label: t('insight.within', { n: r.days }) }))]}
            rows={d.cohorts.map((c) => ({
              key: c.month,
              title: month(c.month),
              cells: { new: number(c.size), ...Object.fromEntries(c.returns.map((r) => [String(r.days), cell(r)])) },
            }))}
          />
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
          <WideTable
            caption={t('insight.channels')}
            name={t('insight.source')}
            lead="bookings"
            columns={[
              { key: 'bookings', label: t('insight.kind.bookings') },
              { key: 'completed', label: t('insight.kind.completed') },
            ]}
            rows={d.channels.map((c) => ({ key: c.source, title: source(c.source), cells: { bookings: number(c.bookings), completed: number(c.completed) } }))}
          />
        </Section>
      )}
      {d.found.some((x) => x.found !== 'unsaid') && (
        <Section title={t('insight.found')} hint={t('insight.found_hint')}>
          <WideTable
            caption={t('insight.found')}
            name={t('insight.source')}
            lead="new"
            columns={[
              { key: 'new', label: t('insight.new_clients') },
              { key: 'back', label: t('insight.within', { n: 60 }) },
            ]}
            rows={d.found.map((s) => ({
              key: s.found,
              title: t(s.found === 'unsaid' ? 'insight.found_unsaid' : `account.found.${s.found}`),
              cells: { new: number(s.size), back: s.returns[0] ? cell(s.returns[0]) : undefined },
            }))}
          />
        </Section>
      )}
      {d.sources.length > 0 && (
        <Section title={t('insight.sources')} hint={t('insight.sources_hint')}>
          <WideTable
            caption={t('insight.sources')}
            name={t('insight.source')}
            lead="new"
            columns={[
              { key: 'new', label: t('insight.new_clients') },
              { key: 'back', label: t('insight.within', { n: 60 }) },
            ]}
            rows={d.sources.map((s) => ({ key: s.source, title: source(s.source), cells: { new: number(s.size), back: s.returns[0] ? cell(s.returns[0]) : undefined } }))}
          />
        </Section>
      )}
      <Definitions items={DEFINED.map((k) => ({ term: t(`insight.term.${k}`), text: t(`insight.def.${k}`, { n: d.smallGroup }) }))} />
      <p className="text-sm text-muted-foreground">{t('insight.as_of', { time: moment(d.asOf) })}</p>
    </>
  );
}
