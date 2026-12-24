import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '@/components/chrome';
import { Empty, Loaded, Note, Table } from '@/components/ui';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useOutlet } from '../clients/data.ts';
import { Section, type Unit, useAmount } from '../stock/parts.tsx';
import { Bars, Definitions } from './charts.tsx';
import { useFigures } from './format.ts';
import { PeriodPicker, usePeriod } from './period.tsx';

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
  const td = 'tabular text-right';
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
          <Table
            caption={t('insight.per_item')}
            head={[
              { key: 'n', label: t('insight.what') },
              { key: 'q', label: t('insight.sold'), align: 'right' },
              { key: 'net', label: t('insight.kind.net'), align: 'right' },
              { key: 'c', label: t('insight.term.cost'), align: 'right' },
              { key: 'k', label: t('insight.kind.commission'), align: 'right' },
              { key: 'f', label: t('insight.fees'), align: 'right' },
              { key: 'l', label: t('insight.term.contribution'), align: 'right' },
              { key: 's', label: t('insight.share'), align: 'right' },
            ]}
          >
            {d.items.map((i) => (
              <tr key={`${i.kind}${i.id}`}>
                <th scope="row">{pick(i.name)}</th>
                <td className={td}>{number(i.qty)}</td>
                <td className={td}>{money(i.net)}</td>
                <td className={td}>{money(i.cost)}</td>
                <td className={td}>{money(i.commission)}</td>
                <td className={td}>{money(i.fees)}</td>
                <td className={`${td} font-bold`}>{money(i.contribution)}</td>
                <td className={td}>{i.contribution === null ? t('insight.unknown') : percent(i.share)}</td>
              </tr>
            ))}
            <tr>
              <th scope="row">{t('common.total')}</th>
              <td />
              <td className={`${td} font-bold`}>{money(d.total.net)}</td>
              <td className={`${td} font-bold`}>{money(d.total.cost)}</td>
              <td className={`${td} font-bold`}>{money(d.total.commission)}</td>
              <td className={`${td} font-bold`}>{money(d.total.fees)}</td>
              <td className={`${td} font-bold`}>{money(d.total.contribution)}</td>
              <td />
            </tr>
          </Table>
        ) : (
          <Empty title={t('insight.no_sales')} />
        )}
      </Section>
      <Section title={t('insight.product_use')} hint={t('insight.product_use_hint')}>
        {d.products.length ? (
          <Table
            caption={t('insight.product_use')}
            head={[
              { key: 'n', label: t('insight.product') },
              { key: 'e', label: t('insight.by_recipe'), align: 'right' },
              { key: 'a', label: t('insight.really_used'), align: 'right' },
              { key: 'd', label: t('insight.difference'), align: 'right' },
              { key: 'c', label: t('insight.cost_head'), align: 'right' },
              { key: 'w', label: t('insight.waste'), align: 'right' },
              { key: 'wc', label: t('insight.waste_cost'), align: 'right' },
              { key: 'h', label: t('insight.on_hand'), align: 'right' },
            ]}
          >
            {d.products.map((p) => {
              const diff = p.actual - p.expected;
              return (
                <tr key={p.id}>
                  <th scope="row">{p.name}</th>
                  <td className={td}>{amount(p.expected, p.unit)}</td>
                  <td className={td}>{amount(p.actual, p.unit)}</td>
                  <td className={td}>{diff === 0 ? amount(0, p.unit) : `${diff > 0 ? '+' : '−'}${amount(Math.abs(diff), p.unit)}`}</td>
                  <td className={td}>{money(p.cost)}</td>
                  <td className={td}>{amount(p.waste, p.unit)}</td>
                  <td className={td}>{money(p.wasteCost)}</td>
                  <td className={td}>{amount(p.onHand, p.unit)}</td>
                </tr>
              );
            })}
          </Table>
        ) : (
          <Empty title={t('insight.no_use')} />
        )}
      </Section>
      {d.staff.length > 0 && (
        <Section title={t('insight.per_person')} hint={t('insight.per_person_hint')}>
          <Table
            caption={t('insight.per_person')}
            head={[
              { key: 'n', label: t('common.name') },
              { key: 'l', label: t('insight.lines'), align: 'right' },
              { key: 's', label: t('insight.kind.net'), align: 'right' },
              { key: 'c', label: t('insight.kind.commission'), align: 'right' },
            ]}
          >
            {d.staff.map((s) => (
              <tr key={s.id}>
                <th scope="row">{s.name}</th>
                <td className={td}>{number(s.lines)}</td>
                <td className={td}>{money(s.net)}</td>
                <td className={td}>{money(s.commission)}</td>
              </tr>
            ))}
          </Table>
        </Section>
      )}
      <Definitions items={DEFINED.map((k) => ({ term: t(`insight.term.${k}`), text: t(`insight.def.${k}`) }))} />
      <p className="text-sm text-muted-foreground">{t('insight.as_of', { time: moment(d.asOf) })}</p>
    </>
  );
}
