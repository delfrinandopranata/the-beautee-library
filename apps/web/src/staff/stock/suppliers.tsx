import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Empty, Loaded, Note } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useFigures } from '../insight/format.ts';
import { PeriodPicker, usePeriod } from '../insight/period.tsx';
import { WideTable } from '../insight/wide-table.tsx';
import { List, Row, Section } from './parts.tsx';

interface Report {
  asOf: number;
  spent: number;
  suppliers: {
    id: string;
    name: string;
    spent: number;
    /** Lines that came without a price. */
    unpriced: number;
    deliveries: number;
    /** From sending the order to its first delivery. */
    days: number | null;
    /** Orders with an expected day, and how many of them came after it. */
    promised: number;
    late: number;
    /** Deliveries that differed from the order. */
    differs: number;
  }[];
  /** The first and the last price of a pack in the period. */
  prices: { productId: string; name: string; supplier: string; from: number; to: number; change: number; at: number }[];
  more: number;
}

export default function SuppliersPage() {
  const { t } = useI18n();
  const branch = useBranch();
  const period = usePeriod('quarter', ['month', 'last_month', 'quarter', 'half', 'year'], 366);
  const { from, to } = period.range;
  const q = useQuery({
    queryKey: ['stock', branch.id, 'suppliers-report', from, to],
    queryFn: () => get<Report>(`/v1/branches/${branch.id}/stock/suppliers-report?from=${from}&to=${to}`),
    enabled: !period.problem,
  });
  return (
    <div className="@container max-w-5xl">
      <PageHeader title={t('stock.by_supplier')} description={t('stock.by_supplier_hint')} />
      <PeriodPicker period={period} />
      {!period.problem && <Loaded query={q}>{(d) => <Figures d={d} />}</Loaded>}
    </div>
  );
}

function Figures({ d }: { d: Report }) {
  const { t, money, number, date } = useI18n();
  const { moment, percent } = useFigures();
  const { timeZone } = useBranch();
  if (!d.suppliers.length) return <Empty title={t('stock.by_supplier_none')}>{t('stock.by_supplier_none_hint')}</Empty>;
  const unpriced = d.suppliers.reduce((n, s) => n + s.unpriced, 0);
  return (
    <>
      <dl className="mb-8">
        <dt className="font-bold">{t('stock.by_supplier_total')}</dt>
        <dd className="tabular font-serif text-3xl">{money(d.spent)}</dd>
        <dd className="text-sm text-muted-foreground">{t('insight.as_of', { time: moment(d.asOf) })}</dd>
      </dl>
      {unpriced > 0 && (
        <Note tone="attention" className="mb-8" title={t('stock.by_supplier_unpriced', { n: unpriced })}>
          {t('stock.by_supplier_unpriced_hint')}
        </Note>
      )}
      <Section title={t('stock.by_supplier_each')} hint={t('stock.by_supplier_each_hint')}>
        <WideTable
          caption={t('stock.by_supplier_each')}
          name={t('stock.supplier')}
          lead="spent"
          columns={[
            { key: 'deliveries', label: t('stock.by_supplier_deliveries') },
            { key: 'days', label: t('stock.by_supplier_days') },
            { key: 'late', label: t('stock.by_supplier_late') },
            { key: 'differs', label: t('stock.by_supplier_differs') },
            { key: 'spent', label: t('stock.by_supplier_spent') },
          ]}
          rows={d.suppliers.map((s) => ({
            key: s.id,
            title: s.name,
            cells: {
              deliveries: number(s.deliveries),
              days: s.days === null ? t('common.unavailable') : number(Math.round(s.days * 10) / 10),
              late: s.promised ? t('stock.by_supplier_of', { n: number(s.late), of: number(s.promised) }) : t('stock.by_supplier_undated'),
              differs: number(s.differs),
              spent: money(s.spent),
            },
            quiet: [...(s.differs ? [] : ['differs']), ...(s.promised ? [] : ['late'])],
          }))}
        />
      </Section>
      <Section title={t('stock.by_supplier_prices')} hint={t('stock.by_supplier_prices_hint')}>
        {d.prices.length ? (
          <>
            <List label={t('stock.by_supplier_prices')}>
              {d.prices.map((p) => (
                <Row
                  key={`${p.productId} ${p.supplier}`}
                  title={
                    <Link to={`/team/stock/${p.productId}`} className="-my-2.5 inline-flex min-h-11 items-center underline underline-offset-4">
                      {p.name}
                    </Link>
                  }
                  detail={
                    <>
                      <p>{t('stock.by_supplier_from_to', { from: money(p.from), to: money(p.to) })}</p>
                      <p>{t('stock.by_supplier_last', { supplier: p.supplier, date: date(p.at, timeZone, 'medium') })}</p>
                    </>
                  }
                  figure={t(p.change > 0 ? 'stock.by_supplier_up' : 'stock.by_supplier_down', { share: percent(Math.abs(p.change)) })}
                />
              ))}
            </List>
            {d.more > 0 && <p className="mt-3 text-sm text-muted-foreground">{t('stock.by_supplier_more', { n: d.more })}</p>}
          </>
        ) : (
          <p className="text-muted-foreground">{t('stock.by_supplier_prices_none')}</p>
        )}
      </Section>
    </>
  );
}
