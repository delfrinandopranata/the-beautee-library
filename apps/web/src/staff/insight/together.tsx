import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '@/components/chrome';
import { Empty, Loaded } from '@/components/ui';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useOutlet } from '../clients/data.ts';
import { List, Row, Section } from '../stock/parts.tsx';
import { useFigures } from './format.ts';
import { PeriodPicker, usePeriod } from './period.tsx';

interface Service {
  id: string;
  name: Bilingual;
  /** All its visits, alone or with others. */
  visits: number;
}
interface Together {
  asOf: number;
  enough: number;
  visits: number;
  /** Visits with more than one service. */
  several: number;
  pairs: { visits: number; services: [Service, Service] }[];
}

export default function TogetherPage() {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const period = usePeriod('quarter', ['month', 'last_month', 'quarter'], 92);
  const { from, to } = period.range;
  const q = useQuery({
    queryKey: ['together', branch.id, from, to],
    queryFn: () => get<Together>(at(`reports/together?from=${from}&to=${to}`)),
    enabled: !period.problem,
  });
  return (
    <div className="max-w-4xl">
      <PageHeader title={t('insight.together')} description={t('insight.together_hint')} />
      <PeriodPicker period={period} />
      {!period.problem && <Loaded query={q}>{(d) => <Report d={d} />}</Loaded>}
    </div>
  );
}

function Report({ d }: { d: Together }) {
  const { t, number, pick } = useI18n();
  const { moment, percent } = useFigures();
  if (!d.visits) return <Empty title={t('insight.together_none')}>{t('insight.together_none_hint')}</Empty>;
  return (
    <>
      <p className="mb-8 max-w-prose text-lg">{t('insight.together_several', { share: percent(d.several / d.visits), several: number(d.several), n: number(d.visits) })}</p>
      <Section title={t('insight.together_pairs')} hint={t('insight.together_pairs_hint', { n: d.enough })}>
        {d.pairs.length ? (
          <List label={t('insight.together_pairs')}>
            {d.pairs.map((p) => (
              <Row
                key={p.services.map((s) => s.id).join()}
                title={p.services.map((s) => pick(s.name)).join(' + ')}
                detail={p.services.map((s) => <p key={s.id}>{t('insight.together_share', { share: percent(p.visits / s.visits), service: pick(s.name) })}</p>)}
                figure={t('insight.together_visits', { n: number(p.visits) })}
              />
            ))}
          </List>
        ) : (
          <p className="text-muted-foreground">{t('insight.together_few', { n: d.enough })}</p>
        )}
      </Section>
      <p className="text-sm text-muted-foreground">{t('insight.as_of', { time: moment(d.asOf) })}</p>
    </>
  );
}
