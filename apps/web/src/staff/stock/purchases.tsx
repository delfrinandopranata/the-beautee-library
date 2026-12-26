import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { More } from '@/components/page';
import { Badge, Button, Checkbox, Empty, Field, Input, Loaded, Note, PartFailed, Sheet, TabPanel, Tabs, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { longer, useShown } from '@/lib/shown';
import { useAction } from '@/lib/use-action';
import { OrderForm } from './order-form.tsx';
import { OrderBadge, type OrderState, type Supplier } from './order-parts.tsx';
import { LinkRow, List, type Product, Row, Section, useToday } from './parts.tsx';
import { productsQuery } from './products.tsx';

interface OrderRow {
  id: string;
  number: string;
  state: OrderState;
  total: number;
  createdAt: number;
  expectedOn: string | null;
  supplier: string;
  items: number;
}

export default function Purchases() {
  const { t } = useI18n();
  const branch = useBranch();
  const [params, setParams] = useSearchParams();
  const view = params.get('view') === 'suppliers' ? 'suppliers' : 'orders';
  const [form, setForm] = useState<Product[] | null>(null);
  const go = useNavigate();
  const stock = useQuery(productsQuery(branch.id));
  const low = stock.data?.products.filter((p) => p.low) ?? [];
  return (
    <>
      <PageHeader
        title={t('stock.purchases')}
        description={t('stock.purchases_hint')}
        actions={view === 'orders' && <Button onClick={() => setForm([])}>{t('stock.new_order')}</Button>}
      />
      <Tabs
        label={t('stock.purchases')}
        value={view}
        onValue={(v) => setParams(v === 'orders' ? {} : { view: v }, { replace: true })}
        tabs={[
          { value: 'orders', label: t('stock.orders') },
          { value: 'suppliers', label: t('stock.suppliers') },
        ]}
      >
        <TabPanel value="orders">
          <PartFailed className="mb-6" query={stock} part={t('pos.products')} />
          {low.length > 0 && (
            <Note
              tone="attention"
              className="mb-6"
              title={t('stock.low_now', { n: low.length })}
              action={
                <Button variant="outline" onClick={() => setForm(low)}>
                  {t('stock.order_low')}
                </Button>
              }
            >
              {low
                .slice(0, 5)
                .map((p) => p.name)
                .join(', ')}
            </Note>
          )}
          <Orders />
        </TabPanel>
        <TabPanel value="suppliers">
          <Suppliers />
        </TabPanel>
      </Tabs>
      {form && <OrderForm start={form} onClose={() => setForm(null)} onSaved={(id) => go(`/team/purchases/${id}`)} />}
    </>
  );
}

function Orders() {
  const { t, money, date, localDate } = useI18n();
  const branch = useBranch();
  const today = useToday();
  const shown = useShown();
  const query = useQuery({
    ...longer(['stock', branch.id, 'orders'], shown.n),
    queryFn: () => get<{ orders: OrderRow[]; more: boolean }>(`/v1/branches/${branch.id}/stock/orders?shown=${shown.n}`),
  });
  return (
    <Loaded query={query}>
      {({ orders, more }) => {
        if (orders.length === 0) return <Empty title={t('stock.no_orders')}>{t('stock.no_orders_hint')}</Empty>;
        const done = (o: OrderRow) => o.state === 'received' || o.state === 'cancelled';
        const row = (o: OrderRow) => (
          <LinkRow
            key={o.id}
            to={`/team/purchases/${o.id}`}
            title={o.supplier}
            detail={
              <>
                {t('stock.order_row', { number: o.number, date: date(o.createdAt, branch.timeZone, 'short'), n: o.items })}
                {!done(o) && o.expectedOn && (
                  <span className="block">{t(o.expectedOn < today ? 'stock.was_expected' : 'stock.is_expected', { date: localDate(o.expectedOn) })}</span>
                )}
              </>
            }
            end={
              <>
                <OrderBadge state={o.state} />
                <span className="tabular font-bold">{money(o.total)}</span>
              </>
            }
          />
        );
        const open = orders.filter((o) => !done(o));
        const closed = orders.filter(done);
        return (
          <>
            <Section title={t('stock.orders_open')}>{open.length ? <List>{open.map(row)}</List> : <p className="text-muted-foreground">{t('stock.orders_open_none')}</p>}</Section>
            {closed.length > 0 && (
              <Section title={t('stock.orders_done')}>
                <List>{closed.map(row)}</List>
              </Section>
            )}
            <More more={more} shown={shown} busy={query.isPlaceholderData} />
          </>
        );
      }}
    </Loaded>
  );
}

function Suppliers() {
  const { t } = useI18n();
  const branch = useBranch();
  const [edit, setEdit] = useState<Supplier | 'new' | null>(null);
  const query = useQuery({ queryKey: ['stock', branch.id, 'suppliers'], queryFn: () => get<{ suppliers: Supplier[] }>('/v1/stock/suppliers') });
  return (
    <>
      <div className="mb-4">
        <Button variant="outline" onClick={() => setEdit('new')}>
          {t('stock.add_supplier')}
        </Button>
      </div>
      <Loaded query={query}>
        {({ suppliers }) =>
          suppliers.length === 0 ? (
            <Empty title={t('stock.no_suppliers')}>{t('stock.no_suppliers_hint')}</Empty>
          ) : (
            <List label={t('stock.suppliers')}>
              {suppliers.map((s) => (
                <Row
                  key={s.id}
                  title={s.name}
                  detail={[s.contact, s.terms].filter(Boolean).map((x) => (
                    <span key={x} className="block">
                      {x}
                    </span>
                  ))}
                  end={
                    <>
                      {s.status === 'retired' && <Badge>{t('stock.supplier_off')}</Badge>}
                      <Button variant="outline" aria-label={t('stock.edit_supplier', { name: s.name })} onClick={() => setEdit(s)}>
                        {t('common.edit')}
                      </Button>
                    </>
                  }
                />
              ))}
            </List>
          )
        }
      </Loaded>
      {edit && <SupplierForm {...(edit === 'new' ? {} : { supplier: edit })} onClose={() => setEdit(null)} />}
    </>
  );
}

function SupplierForm({ supplier, onClose }: { supplier?: Supplier; onClose(): void }) {
  const { t } = useI18n();
  const branch = useBranch();
  const [d, setD] = useState({ name: supplier?.name ?? '', contact: supplier?.contact ?? '', terms: supplier?.terms ?? '' });
  const [off, setOff] = useState(supplier?.status === 'retired');
  const save = useAction({ refresh: [['stock', branch.id, 'suppliers']], onDone: onClose });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (supplier) save.run({ method: 'PUT', path: `/v1/stock/suppliers/${supplier.id}`, body: { supplier: d, status: off ? 'retired' : 'active' } });
    else save.run({ path: '/v1/stock/suppliers', body: d });
  };
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={supplier ? supplier.name : t('stock.add_supplier')}
      footer={
        <Button type="submit" form="supplier" busy={save.busy}>
          {supplier ? t('common.save') : t('stock.add_supplier')}
        </Button>
      }
    >
      <form id="supplier" onSubmit={submit} className="grid gap-5">
        <Field label={t('common.name')}>
          <Input required maxLength={120} autoComplete="off" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} />
        </Field>
        <Field label={t('stock.supplier_contact')} optional hint={t('stock.supplier_contact_hint')}>
          <Input maxLength={200} value={d.contact} onChange={(e) => setD({ ...d, contact: e.target.value })} />
        </Field>
        <Field label={t('stock.supplier_terms')} optional hint={t('stock.supplier_terms_hint')}>
          <Textarea maxLength={300} value={d.terms} onChange={(e) => setD({ ...d, terms: e.target.value })} />
        </Field>
        {supplier && <Checkbox label={t('stock.supplier_retire')} checked={off} onCheckedChange={(v) => setOff(v === true)} />}
      </form>
    </Sheet>
  );
}
