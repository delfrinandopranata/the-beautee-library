import { useQuery } from '@tanstack/react-query';
import { Ban, CalendarClock, PackageOpen, ShoppingBasket, TriangleAlert, Truck } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Choices, Empty, Field, Input, Loaded } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useKept } from '../memory.ts';
import { LowNote } from './low-note.tsx';
import { type AttentionLot, exact, LinkRow, List, matches, type Product, type ProductList, Section, useAmount } from './parts.tsx';
import { ProductForm } from './product-form.tsx';
import { ProductPrices } from './product-prices.tsx';
import { ScanButton } from './scan.tsx';

export const productsQuery = (branchId: string) => ({ queryKey: ['stock', branchId, 'products'], queryFn: () => get<ProductList>(`/v1/branches/${branchId}/stock/products`) });

const FILTERS = ['active', 'low', 'retail', 'service', 'retired'] as const;
type Filter = (typeof FILTERS)[number];
const SHOW: Record<Filter, (p: Product) => boolean> = {
  active: (p) => p.status === 'active',
  low: (p) => p.low,
  retail: (p) => p.status === 'active' && p.kind === 'retail',
  service: (p) => p.status === 'active' && p.kind !== 'retail',
  retired: (p) => p.status === 'retired',
};

export default function Products() {
  const { t } = useI18n();
  const { can } = useSession();
  const branch = useBranch();
  const [adding, setAdding] = useState(false);
  const [pricing, setPricing] = useState(false);
  const query = useQuery(productsQuery(branch.id));
  const priced = query.data?.products.filter((p) => SHOW.retail(p) && !!p.price) ?? [];
  const go = useNavigate();
  return (
    <>
      <PageHeader
        title={t('stock.title')}
        description={t('stock.lead')}
        actions={
          can('stock.manage') && (
            <>
              {priced.length > 0 && (
                <Button asChild variant="outline">
                  <Link to="/team/stock/labels">{t('stock.labels')}</Link>
                </Button>
              )}
              {priced.length > 1 && (
                <Button variant="outline" onClick={() => setPricing(true)}>
                  {t('menu.prices')}
                </Button>
              )}
              <Button onClick={() => setAdding(true)}>{t('stock.add_product')}</Button>
            </>
          )
        }
      />
      <Loaded query={query}>{(d) => <Shelf data={d} />}</Loaded>
      {pricing && <ProductPrices products={priced} onClose={() => setPricing(false)} />}
      {adding && <ProductForm onClose={() => setAdding(false)} onSaved={(id) => go(`/team/stock/${id}`)} />}
    </>
  );
}

function Shelf({ data }: { data: ProductList }) {
  const { t } = useI18n();
  const go = useNavigate();
  const { can } = useSession();
  const [q, setQ] = useKept('products.q', '');
  const [filter, setFilter] = useKept<Filter>('products.filter', 'active');
  const [all, setAll] = useKept('products.all', false);
  const low = data.products.filter((p) => p.low);
  const shown = data.products.filter((p) => SHOW[filter](p) && matches(p, q));
  const page = all ? shown : shown.slice(0, 60);
  if (data.products.length === 0) return <Empty title={t('stock.empty')}>{t('stock.empty_hint')}</Empty>;
  return (
    <>
      {can('stock.manage') && <LowNote products={data.products} />}
      {data.attention.length > 0 && <Attention lots={data.attention} today={data.today} />}
      <Section title={t('stock.all_products')}>
        <div className="mb-4 grid gap-4">
          <Field label={t('stock.search')} hint={t('stock.scan_hint')} className="max-w-xl">
            <Input
              type="search"
              autoComplete="off"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                const hit = e.key === 'Enter' ? exact(data.products, q) : undefined;
                if (hit) go(`/team/stock/${hit.id}`);
              }}
            />
          </Field>
          <ScanButton
            className="justify-self-start"
            onCode={(code) => {
              const hit = exact(data.products, code);
              if (hit) go(`/team/stock/${hit.id}`);
              else setQ(code);
            }}
          />
          <Choices<Filter>
            layout="chips"
            label={t('stock.filter')}
            value={filter}
            onValue={setFilter}
            options={FILTERS.filter((f) => f === 'active' || data.products.some(SHOW[f])).map((f) => ({
              value: f,
              label: f === 'low' ? t('stock.filter_low', { n: low.length }) : t(`stock.filter_${f}`),
            }))}
          />
        </div>
        {shown.length === 0 ? (
          <Empty title={t('stock.nothing_found')}>{t('stock.nothing_found_hint')}</Empty>
        ) : (
          <List label={t('stock.all_products')}>
            {page.map((p) => (
              <ProductRow key={p.id} p={p} />
            ))}
          </List>
        )}
        {shown.length > page.length && (
          <Button variant="outline" className="mt-4" onClick={() => setAll(true)}>
            {t('stock.show_all', { n: shown.length })}
          </Button>
        )}
      </Section>
    </>
  );
}

function ProductRow({ p }: { p: Product }) {
  const { t, money, date, localDate } = useI18n();
  const { timeZone } = useBranch();
  const { amount } = useAmount();
  const detail = [p.sku, p.kind === 'retail' && p.price !== null ? money(p.price) : t(`stock.kind.${p.kind}`)].join(', ');
  return (
    <LinkRow
      to={`/team/stock/${p.id}`}
      title={p.name}
      detail={
        <>
          {detail}
          {p.nextPrice !== null && p.nextPriceAt !== null && (
            <span className="block">{t('stock.price_from', { price: money(p.nextPrice), date: date(p.nextPriceAt, timeZone, 'medium') })}</span>
          )}
          {p.nextExpiry && <span className="block">{t('stock.first_expires', { date: localDate(p.nextExpiry) })}</span>}
        </>
      }
      end={
        <>
          {p.held > 0 && (
            <Badge tone="destructive" icon={Ban}>
              {t('stock.held_back', { amount: amount(p.held, p.baseUnit) })}
            </Badge>
          )}
          {p.arriving > 0 && <Badge icon={Truck}>{t('stock.arriving', { amount: amount(p.arriving, p.baseUnit) })}</Badge>}
          {p.ordered > 0 && <Badge icon={ShoppingBasket}>{t('stock.already_ordered', { amount: amount(p.ordered, p.baseUnit) })}</Badge>}
          {p.status === 'active' && p.usable + p.held === 0 ? (
            <Badge tone="attention" icon={PackageOpen}>
              {t('stock.none_left')}
            </Badge>
          ) : (
            p.low && (
              <Badge tone="attention" icon={TriangleAlert}>
                {t('stock.low')}
              </Badge>
            )
          )}
        </>
      }
      amount={amount(p.usable, p.baseUnit)}
    />
  );
}

function Attention({ lots, today }: { lots: AttentionLot[]; today: string }) {
  const { t, localDate } = useI18n();
  const { amount } = useAmount();
  const [all, setAll] = useState(false);
  const shown = all ? lots : lots.slice(0, 6);
  return (
    <Section title={t('stock.attention')} hint={t('stock.attention_hint')}>
      <List>
        {shown.map((l) => {
          const out = l.state !== 'ok';
          const past = l.expiresOn !== null && l.expiresOn < today;
          return (
            <LinkRow
              key={l.id}
              to={`/team/stock/${l.productId}`}
              title={l.name}
              detail={t('stock.lot_amount', { lot: l.code, amount: amount(l.qty, l.baseUnit) })}
              end={
                <Badge tone={out || past ? 'destructive' : 'attention'} icon={out ? Ban : CalendarClock}>
                  {out ? t(`stock.state.${l.state}`) : t(past ? 'stock.expired_on' : 'stock.expires_on', { date: localDate(l.expiresOn ?? today) })}
                </Badge>
              }
            />
          );
        })}
      </List>
      {lots.length > shown.length && (
        <Button variant="outline" className="mt-3" onClick={() => setAll(true)}>
          {t('stock.show_all', { n: lots.length })}
        </Button>
      )}
    </Section>
  );
}
