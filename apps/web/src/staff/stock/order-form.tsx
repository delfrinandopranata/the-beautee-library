import { useQuery } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { FormSheet } from '@/components/form-sheet';
import { Button, Failed, Field, Group, Input, MoneyInput, Note, Select, Sheet, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import type { Order, Supplier } from './order-parts.tsx';
import { AmountInput, type Product, ProductPicker, useAmount } from './parts.tsx';
import { productsQuery } from './products.tsx';

type Line = { productId: string; name: string; baseUnit: Product['baseUnit']; packSize: number; qty: number | null; cost: number | null; priced?: boolean };
/** The last order of a product, to start the next one from. */
interface Last {
  productId: string;
  qty: number;
  cost: number;
  supplierId: string;
  supplier: string;
  at: number;
}
/** The same price per unit as last time. */
const atLastPrice = (last: Last | undefined, qty: number | null) => (last && qty ? Math.round((last.cost / last.qty) * qty) : null);

type Start = Pick<Product, 'id' | 'name' | 'baseUnit' | 'packSize'>;

export function OrderForm({ order, start = [], onClose, onSaved }: { order?: Order; start?: Start[]; onClose(): void; onSaved?(id: string): void }) {
  const { t } = useI18n();
  const branch = useBranch();
  const products = useQuery(productsQuery(branch.id));
  const suppliers = useQuery({ queryKey: ['stock', branch.id, 'suppliers'], queryFn: () => get<{ suppliers: Supplier[] }>('/v1/stock/suppliers') });
  const last = useQuery({ queryKey: ['stock', branch.id, 'last-orders'], queryFn: () => get<{ last: Last[] }>(`/v1/branches/${branch.id}/stock/last-orders`) });
  const failed = products.error ?? suppliers.error ?? last.error;
  if (failed)
    return (
      <Sheet open onOpenChange={onClose} title={t('stock.new_order')}>
        <Failed error={failed} onRetry={() => Promise.all([products.refetch(), suppliers.refetch(), last.refetch()])} />
      </Sheet>
    );
  if (!products.data || !suppliers.data || !last.data) return null;
  return (
    <Form
      {...(order ? { order } : {})}
      {...(onSaved ? { onSaved } : {})}
      start={start}
      last={last.data.last}
      suppliers={suppliers.data.suppliers.filter((x) => x.status === 'active' || x.id === order?.supplier.id)}
      products={products.data.products.filter((x) => x.status === 'active')}
      onClose={onClose}
      title={order ? t('stock.edit_order') : t('stock.new_order')}
    />
  );
}

function Form({
  order,
  start,
  last,
  suppliers,
  products,
  title,
  onClose,
  onSaved,
}: {
  order?: Order;
  start: Start[];
  last: Last[];
  suppliers: Supplier[];
  products: Product[];
  title: string;
  onClose(): void;
  onSaved?(id: string): void;
}) {
  const { t, money, date } = useI18n();
  const { packs } = useAmount();
  const branch = useBranch();
  const lastOf = (productId: string) => last.find((x) => x.productId === productId);
  const lineFor = (p: Start): Line => {
    const before = lastOf(p.id);
    return { productId: p.id, name: p.name, baseUnit: p.baseUnit, packSize: p.packSize, qty: before?.qty ?? null, cost: before?.cost ?? null };
  };
  const usual = (all: readonly Start[]) => {
    const [one, ...others] = [...new Set(all.flatMap((p) => lastOf(p.id)?.supplierId ?? []))].filter((id) => suppliers.some((s) => s.id === id));
    return one && !others.length ? one : '';
  };
  const [supplierId, setSupplier] = useState(order?.supplier.id ?? (suppliers.length === 1 ? (suppliers[0]?.id ?? '') : usual(start)));
  const [expectedOn, setExpected] = useState(order?.expectedOn ?? '');
  const [note, setNote] = useState(order?.note ?? '');
  const [lines, setLines] = useState<Line[]>(() =>
    order ? order.lines.flatMap((l) => (l.product ? [{ ...l.product, productId: l.productId, qty: l.qty, cost: l.cost, priced: true }] : [])) : start.map(lineFor),
  );
  const save = useAction<{ id?: string }>({
    refresh: [['stock', branch.id]],
    onDone: (r) => {
      onClose();
      if (r.id) onSaved?.(r.id);
    },
  });
  const change = (id: string, patch: Partial<Line>) => setLines((all) => all.map((l) => (l.productId === id ? { ...l, ...patch } : l)));
  const submit = () => {
    const body = { supplierId, expectedOn: expectedOn || null, note, lines: lines.map((l) => ({ productId: l.productId, qty: l.qty, cost: l.cost })) };
    if (order) save.run({ method: 'PUT', path: `/v1/branches/${branch.id}/stock/orders/${order.id}`, body: { order: body, version: order.version } });
    else save.run({ path: `/v1/branches/${branch.id}/stock/orders`, body });
  };
  return (
    <FormSheet
      wide
      title={title}
      description={t('stock.order_hint')}
      extra={<p className="mr-auto self-center font-bold">{t('stock.order_total', { total: money(lines.reduce((a, l) => a + (l.cost ?? 0), 0)) })}</p>}
      action={t('stock.save_order')}
      busy={save.busy}
      onClose={onClose}
      onSave={submit}
    >
      <div className="grid gap-6">
        {suppliers.length === 0 && (
          <Note tone="attention">
            {t('stock.supplier_first')}{' '}
            <Link className="underline underline-offset-4" to="/team/purchases?view=suppliers">
              {t('stock.suppliers')}
            </Link>
          </Note>
        )}
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t('stock.supplier')} needed={!supplierId && t('common.wrong.choose')}>
            <Select value={supplierId} onChange={(e) => setSupplier(e.target.value)}>
              <option value="">{t('stock.choose_supplier')}</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('stock.expected_on')} optional>
            <Input type="date" value={expectedOn} onChange={(e) => setExpected(e.target.value)} />
          </Field>
        </div>
        <Group label={<span className="sr-only">{t('stock.add_line')}</span>} needed={!lines.length && t('stock.send_needed')}>
          <ProductPicker
            label={t('stock.add_line')}
            products={products.filter((p) => !lines.some((l) => l.productId === p.id))}
            onPick={(p) => {
              setLines([...lines, lineFor(p)]);
              if (!supplierId) setSupplier(usual([p]));
            }}
          />
        </Group>
        {lines.length > 0 && (
          <ul className="divide-y divide-border border-y border-border">
            {lines.map((l) => {
              const p = products.find((x) => x.id === l.productId);
              const before = lastOf(l.productId);
              return (
                <li key={l.productId} className="grid gap-3 py-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <h3>{l.name}</h3>
                      {p && (
                        <p className="text-sm text-muted-foreground">
                          {t('stock.on_shelf', { amount: packs(p.usable, p.baseUnit, p.packSize) })}
                          {!order && p.ordered > 0 && <span className="block">{t('stock.already_ordered', { amount: packs(p.ordered, p.baseUnit, p.packSize) })}</span>}
                        </p>
                      )}
                      {before && (
                        <p className="text-sm text-muted-foreground">
                          {t('stock.last_order', {
                            amount: packs(before.qty, l.baseUnit, l.packSize),
                            cost: money(before.cost),
                            supplier: before.supplier,
                            date: date(before.at, branch.timeZone),
                          })}
                        </p>
                      )}
                    </div>
                    <Button variant="ghost" size="icon" aria-label={t('stock.remove_line', { name: l.name })} onClick={() => setLines(lines.filter((x) => x !== l))}>
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                  <AmountInput
                    label={t('stock.quantity')}
                    value={l.qty}
                    needed={!l.qty && t('common.wrong.missing')}
                    onValue={(qty) => change(l.productId, before && !l.priced ? { qty, cost: atLastPrice(before, qty) } : { qty })}
                    unit={l.baseUnit}
                    packSize={l.packSize}
                  />
                  <Field label={t('stock.line_cost')} className="max-w-60" needed={l.cost === null && t('common.wrong.missing')}>
                    <MoneyInput value={l.cost} onValue={(cost) => change(l.productId, { cost, priced: true })} />
                  </Field>
                </li>
              );
            })}
          </ul>
        )}
        <Field label={t('common.note')} optional>
          <Textarea maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </FormSheet>
  );
}
