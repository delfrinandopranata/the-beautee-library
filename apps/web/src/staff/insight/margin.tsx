import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '@/components/chrome';
import { Empty, Loaded, Note } from '@/components/ui';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useOutlet } from '../clients/data.ts';
import { Section, type Unit, useAmount } from '../stock/parts.tsx';
import { Bars, Definitions } from './charts.tsx';
import { useFigures } from './format.ts';
import { PeriodPicker, usePeriod } from './period.tsx';
import { WideTable } from './wide-table.tsx';

type Included = 'products' | 'commission' | 'payment_fees';
type Excluded = 'wages' | 'rent' | 'marketing' | 'waste' | 'other_expenses';
interface Margin {
  asOf: number;
  included: Included[];
  excluded: Excluded[];
  items: {
    kind: 'service' | 'product';
    id: string;
    name: Bilingual;
    qty: number;
    net: number;
    cost: number | null;
    missing: number;
    commission: number;
    fees: number;
    feesWaiting: number;
    contribution: number | null;
    share: number | null;
  }[];
  total: { net: number; cost: number | null; commission: number; fees: number; contribution: number | null; unknown: number };
  products: { id: string; name: string; unit: Unit; expected: number; actual: number; cost: number | null; waste: number; wasteCost: number | null; onHand: number }[];
  staff: { id: string; name: string; net: number; lines: number; commission: number }[];
}
const DEFINED = ['contribution', 'cost', 'recipe'] as const;

export default function MarginPage() {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const period = usePeriod('month', ['week', 'month', 'last_month', 'quarter'], 366);
  const { from, to } = period.range;
  const q = useQuery({ queryKey: ['margin', branch.id, from, to], queryFn: () => get<Margin>(at(`reports/margin?from=${from}&to=${to}`)), enabled: !period.problem });
  return (
    <div className="max-w-5xl">
      <PageHeader title={t('insight.margin')} description={t('insight.margin_hint')} />
      <PeriodPicker period={period} />
      {!period.problem && <Loaded query={q}>{(d) => <Report d={d} />}</Loaded>}
    </div>
  );
}

function Report({ d }: { d: Margin }) {
  const { t, number, pick } = useI18n();
  const { percent, money, moment } = useFigures();
  const { amount } = useAmount();
  const waiting = d.items.filter((i) => i.feesWaiting > 0).length;
  const known = d.items.filter((i) => i.contribution !== null && i.contribution > 0);
  return (
    <>
      <Note className="mb-6" title={t('insight.what_is_in')}>
        <p>{t('insight.included', { list: d.included.map((x) => t(`insight.cost.${x}`)).join(', ') })}</p>
        <p>{t('insight.excluded', { list: d.excluded.map((x) => t(`insight.cost.${x}`)).join(', ') })}</p>
      </Note>
      {d.total.unknown > 0 && (
        <Note tone="attention" className="mb-6" title={t('insight.cost_missing', { n: d.total.unknown })}>
          {t('insight.cost_missing_hint')}
        </Note>
      )}
      {waiting > 0 && (
        <Note tone="attention" className="mb-6">
          {t('insight.fees_waiting', { n: waiting })}
        </Note>
      )}
      {known.length > 1 && (
        <Bars
          title={t('insight.left_per_item')}
          hint={t('insight.left_per_item_hint')}
          valueHead={t('insight.term.contribution')}
          legend={{ value: t('insight.term.contribution'), against: t('insight.kind.net') }}
          format={money}
          rows={[...known]
            .sort((a, b) => (b.contribution ?? 0) - (a.contribution ?? 0))
            .slice(0, 10)
            .map((i) => ({ key: `${i.kind}${i.id}`, label: pick(i.name), value: i.contribution, against: i.net }))}
        />
      )}
      <Section title={t('insight.per_item')} hint={t('insight.per_item_hint')}>
        {d.items.length ? (
          <WideTable
            caption={t('insight.per_item')}
            name={t('insight.what')}
            lead="left"
            columns={[
              { key: 'sold', label: t('insight.sold') },
              { key: 'net', label: t('insight.kind.net') },
              { key: 'cost', label: t('insight.term.cost') },
              { key: 'commission', label: t('insight.kind.commission') },
              { key: 'fees', label: t('insight.fees') },
              { key: 'left', label: t('insight.term.contribution') },
              { key: 'share', label: t('insight.share') },
            ]}
            rows={[
              ...d.items.map((i) => ({
                key: `${i.kind}${i.id}`,
                title: pick(i.name),
                cells: {
                  sold: number(i.qty),
                  net: money(i.net),
                  cost: money(i.cost),
                  commission: money(i.commission),
                  fees: money(i.fees),
                  left: money(i.contribution),
                  share: i.contribution === null ? t('insight.unknown') : percent(i.share),
                },
              })),
              {
                key: 'total',
                title: t('common.total'),
                total: true,
                cells: {
                  net: money(d.total.net),
                  cost: money(d.total.cost),
                  commission: money(d.total.commission),
                  fees: money(d.total.fees),
                  left: money(d.total.contribution),
                },
              },
            ]}
          />
        ) : (
          <Empty title={t('insight.no_sales')} />
        )}
      </Section>
      <Section title={t('insight.product_use')} hint={t('insight.product_use_hint')}>
        {d.products.length ? (
          <WideTable
            caption={t('insight.product_use')}
            name={t('insight.product')}
            lead="difference"
            columns={[
              { key: 'recipe', label: t('insight.by_recipe') },
              { key: 'used', label: t('insight.really_used') },
              { key: 'difference', label: t('insight.difference') },
              { key: 'cost', label: t('insight.cost_head') },
              { key: 'waste', label: t('insight.waste') },
              { key: 'wasteCost', label: t('insight.waste_cost') },
              { key: 'onHand', label: t('insight.on_hand') },
            ]}
            rows={d.products.map((p) => {
              const diff = p.actual - p.expected;
              return {
                key: p.id,
                title: p.name,
                cells: {
                  recipe: amount(p.expected, p.unit),
                  used: amount(p.actual, p.unit),
                  difference: diff === 0 ? amount(0, p.unit) : `${diff > 0 ? '+' : '−'}${amount(Math.abs(diff), p.unit)}`,
                  cost: money(p.cost),
                  waste: amount(p.waste, p.unit),
                  wasteCost: money(p.wasteCost),
                  onHand: amount(p.onHand, p.unit),
                },
              };
            })}
          />
        ) : (
          <Empty title={t('insight.no_use')} />
        )}
      </Section>
      {d.staff.length > 0 && (
        <Section title={t('insight.per_person')} hint={t('insight.per_person_hint')}>
          <WideTable
            caption={t('insight.per_person')}
            name={t('common.name')}
            lead="net"
            columns={[
              { key: 'lines', label: t('insight.lines') },
              { key: 'net', label: t('insight.kind.net') },
              { key: 'commission', label: t('insight.kind.commission') },
            ]}
            rows={d.staff.map((s) => ({ key: s.id, title: s.name, cells: { lines: number(s.lines), net: money(s.net), commission: money(s.commission) } }))}
          />
        </Section>
      )}
      <Definitions items={DEFINED.map((k) => ({ term: t(`insight.term.${k}`), text: t(`insight.def.${k}`) }))} />
      <p className="text-sm text-muted-foreground">{t('insight.as_of', { time: moment(d.asOf) })}</p>
    </>
  );
}
