import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { Button, Checkbox, Empty, Loaded } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { shopBars } from './bars.ts';
import { BackLink, type Product } from './parts.tsx';
import { productsQuery } from './products.tsx';

const priceOf = (p: Product, planned: boolean) => (planned ? (p.nextPrice ?? p.price) : p.price) ?? 0;

/** Price labels for the shelf, to print on plain paper and cut. */
export default function ShelfLabels() {
  const { t, money } = useI18n();
  const branch = useBranch();
  const query = useQuery(productsQuery(branch.id));
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [planned, setPlanned] = useState(false);
  const sold = query.data?.products.filter((p) => p.status === 'active' && p.kind === 'retail' && !!p.price) ?? [];
  const chosen = sold.filter((p) => !left.has(p.id));
  const toggle = (id: string, on: boolean) => {
    const next = new Set(left);
    if (on) next.delete(id);
    else next.add(id);
    setLeft(next);
  };
  return (
    <>
      <style>{'@media print { @page { size: A4; margin: 10mm } main { padding: 0 !important; max-width: none !important } }'}</style>
      <div className="no-print">
        <PageHeader
          back={<BackLink to="/team/stock">{t('stock.title')}</BackLink>}
          title={t('stock.labels')}
          description={t('stock.labels_hint')}
          actions={
            <Button onClick={() => print()} disabled={chosen.length === 0}>
              <Printer aria-hidden /> {t('stock.labels_print', { n: chosen.length })}
            </Button>
          }
        />
      </div>
      <Loaded query={query}>
        {() =>
          sold.length === 0 ? (
            <Empty title={t('stock.labels_none')}>{t('stock.labels_none_hint')}</Empty>
          ) : (
            <>
              <fieldset className="no-print mb-8">
                <legend className="mb-2 font-bold">{t('stock.labels_choose')}</legend>
                <Checkbox
                  label={t('stock.labels_all', { n: sold.length })}
                  checked={chosen.length === sold.length}
                  onCheckedChange={(x) => setLeft(x === true ? new Set() : new Set(sold.map((p) => p.id)))}
                />
                <div className="mt-2 grid gap-x-6 border-t border-border pt-2 sm:grid-cols-2 xl:grid-cols-3">
                  {sold.map((p) => (
                    <Checkbox key={p.id} label={p.name} hint={money(priceOf(p, planned))} checked={!left.has(p.id)} onCheckedChange={(x) => toggle(p.id, x === true)} />
                  ))}
                </div>
                {sold.some((p) => p.nextPrice !== null) && (
                  <Checkbox className="mt-4" label={t('stock.labels_planned')} checked={planned} onCheckedChange={(x) => setPlanned(x === true)} />
                )}
              </fieldset>
              {chosen.length > 0 && (
                <ul aria-label={t('stock.labels')} className="grid grid-cols-[repeat(auto-fill,62mm)] bg-white text-black">
                  {chosen.map((p) => (
                    <Label key={p.id} p={p} price={money(priceOf(p, planned))} />
                  ))}
                </ul>
              )}
            </>
          )
        }
      </Loaded>
    </>
  );
}

function Label({ p, price }: { p: Product; price: string }) {
  const bars = shopBars(p.barcode);
  return (
    <li className="flex h-[38mm] w-[62mm] break-inside-avoid flex-col border border-dashed border-neutral-500 p-[2.5mm] leading-tight">
      <p className="line-clamp-2 text-[3.6mm] [overflow-wrap:anywhere]">{p.name}</p>
      <p className="tabular font-serif text-[7mm] font-bold">{price}</p>
      <div className="mt-auto flex items-end justify-between gap-[2mm]">
        <p className="min-w-0 text-[2.6mm] [overflow-wrap:anywhere]">{p.sku}</p>
        {bars && <Bars bars={bars} code={p.barcode} />}
      </div>
    </li>
  );
}

/** At the size that shops print, with the empty edges that a scanner needs. */
function Bars({ bars, code }: { bars: string; code: string }) {
  const wide = bars.length + 18;
  return (
    <div className="shrink-0 text-center">
      <svg aria-hidden="true" viewBox={`0 0 ${wide} 30`} preserveAspectRatio="none" shapeRendering="crispEdges" style={{ width: `${(wide * 0.33).toFixed(2)}mm`, height: '9mm' }}>
        <path d={[...bars].map((b, i) => (b === '1' ? `M${i + 11} 0h1v30h-1z` : '')).join('')} fill="#000" />
      </svg>
      <p className="tabular text-[2.4mm]">{code}</p>
    </div>
  );
}
