import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Choices, Empty, Loaded, Note } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useFigures } from '../insight/format.ts';
import { WideTable } from '../insight/wide-table.tsx';
import { KINDS, type ProductKind, Section, type Unit, useAmount } from './parts.tsx';

interface Valued {
  id: string;
  name: string;
  kind: ProductKind;
  baseUnit: Unit;
  packSize: number;
  qty: number;
  value: number;
  /** How much of it has no cost on record. */
  missing: number;
  expiring: number;
  expiringQty: number;
  usedAt: number | null;
  idle: boolean;
}
interface StockValue {
  asOf: number;
  expiringDays: number;
  idleDays: number;
  total: { value: number; expiring: number; idle: number; missing: number };
  products: Valued[];
}
const SHOW = {
  all: () => true,
  expiring: (p: Valued) => p.expiringQty > 0,
  idle: (p: Valued) => p.idle,
};
type Shown = keyof typeof SHOW;

export default function StockValuePage() {
  const { t } = useI18n();
  const branch = useBranch();
  const q = useQuery({ queryKey: ['stock', branch.id, 'value'], queryFn: () => get<StockValue>(`/v1/branches/${branch.id}/stock/value`) });
  return (
    <div className="@container max-w-5xl">
      <PageHeader title={t('stock.value')} description={t('stock.value_hint', { outlet: branch.name })} />
      <Loaded query={q}>{(d) => (d.products.length ? <Value d={d} /> : <Empty title={t('stock.value_none')}>{t('stock.value_none_hint')}</Empty>)}</Loaded>
    </div>
  );
}

function Value({ d }: { d: StockValue }) {
  const { t, money, date } = useI18n();
  const { moment } = useFigures();
  const { packs, amount } = useAmount();
  const { timeZone } = useBranch();
  const [show, setShow] = useState<Shown>('all');
  const shown = d.products.filter(SHOW[show]);
  const worth = (p: Valued) => (p.missing === p.qty ? t('insight.unknown') : money(p.value));
  const kinds = KINDS.map((kind) => ({ kind, of: d.products.filter((p) => p.kind === kind) })).filter((k) => k.of.length > 0);
  const figures = [
    { label: t('stock.value_total'), value: d.total.value, hint: t('stock.value_at', { time: moment(d.asOf) }) },
    { label: t('stock.value_expiring', { n: d.expiringDays }), value: d.total.expiring, hint: t('stock.value_products', { n: d.products.filter(SHOW.expiring).length }) },
    { label: t('stock.value_idle', { n: d.idleDays }), value: d.total.idle, hint: t('stock.value_products', { n: d.products.filter(SHOW.idle).length }) },
  ];
  return (
    <>
      <dl className="mb-8 grid gap-x-8 gap-y-5 @2xl:grid-cols-3">
        {figures.map((f) => (
          <div key={f.label}>
            <dt className="font-bold">{f.label}</dt>
            <dd className="tabular font-serif text-3xl">{money(f.value)}</dd>
            <dd className="text-sm text-muted-foreground">{f.hint}</dd>
          </div>
        ))}
      </dl>
      {d.total.missing > 0 && (
        <Note tone="attention" className="mb-8" title={t('stock.value_missing', { n: d.total.missing })}>
          {t('stock.value_missing_hint')}
        </Note>
      )}
      {kinds.length > 1 && (
        <Section title={t('stock.value_by_kind')}>
          <dl className="max-w-md divide-y divide-border border-y border-border">
            {kinds.map(({ kind, of }) => (
              <div key={kind} className="flex justify-between gap-4 py-2">
                <dt>{t(`stock.kind.${kind}`)}</dt>
                <dd className="tabular font-bold">{money(of.reduce((n, p) => n + p.value, 0))}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
      <Section title={t('stock.value_by_product')} hint={t('stock.value_by_product_hint')}>
        <Choices<Shown>
          layout="chips"
          className="mb-4"
          label={t('stock.filter')}
          value={show}
          onValue={setShow}
          options={[
            { value: 'all', label: t('stock.value_all') },
            { value: 'expiring', label: t('stock.value_show_expiring') },
            { value: 'idle', label: t('stock.value_show_idle') },
          ]}
        />
        {shown.length ? (
          <WideTable
            key={show}
            caption={t('stock.value_by_product')}
            name={t('insight.product')}
            lead="value"
            columns={[
              { key: 'qty', label: t('stock.value_here') },
              { key: 'expiring', label: t('stock.value_soon', { n: d.expiringDays }) },
              { key: 'used', label: t('stock.value_used') },
              { key: 'value', label: t('stock.value_cost') },
            ]}
            rows={[
              ...shown.map((p) => ({
                key: p.id,
                title: (
                  <Link to={`/team/stock/${p.id}`} className="-my-2.5 inline-flex min-h-11 items-center underline underline-offset-4">
                    {p.name}
                  </Link>
                ),
                cells: {
                  qty: packs(p.qty, p.baseUnit, p.packSize),
                  expiring: p.expiringQty ? amount(p.expiringQty, p.baseUnit) : t('common.none'),
                  used: p.usedAt ? date(p.usedAt, timeZone, 'medium') : t('stock.value_never'),
                  value: worth(p),
                },
                quiet: p.expiringQty ? [] : ['expiring'],
              })),
              { key: 'total', title: t('common.total'), total: true, cells: { value: money(shown.reduce((n, p) => n + p.value, 0)) } },
            ]}
          />
        ) : (
          <Empty title={t(show === 'idle' ? 'stock.value_idle_none' : 'stock.value_expiring_none')} />
        )}
      </Section>
    </>
  );
}
