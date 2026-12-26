import { useQuery } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Button, Failed, Field, Input, MoneyInput, Note, Select, Sheet, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import type { Order, Supplier } from './order-parts.tsx';
import { AmountInput, type Product, ProductPicker, useAmount } from './parts.tsx';
import { productsQuery } from './products.tsx';

type Line = { productId: string; name: string; baseUnit: Product['baseUnit']; packSize: number; qty: number | null; cost: number | null };

type Start = Pick<Product, 'id' | 'name' | 'baseUnit' | 'packSize'>;

export function OrderForm({ order, start = [], onClose, onSaved }: { order?: Order; start?: Start[]; onClose(): void; onSaved?(id: string): void }) {
  const { t } = useI18n();
  const branch = useBranch();
  const products = useQuery(productsQuery(branch.id));
  const suppliers = useQuery({ queryKey: ['stock', branch.id, 'suppliers'], queryFn: () => get<{ suppliers: Supplier[] }>('/v1/stock/suppliers') });
  const failed = products.error ?? suppliers.error;
  if (failed)
    return (
      <Sheet open onOpenChange={onClose} title={t('stock.new_order')}>
        <Failed error={failed} onRetry={() => Promise.all([products.refetch(), suppliers.refetch()])} />
      </Sheet>
    );
  if (!products.data || !suppliers.data) return null;
  return (
    <Form
      {...(order ? { order } : {})}
      {...(onSaved ? { onSaved } : {})}
      start={start}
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
  suppliers,
  products,
  title,
  onClose,
  onSaved,
}: {
  order?: Order;
  start: Start[];
  suppliers: Supplier[];
  products: Product[];
  title: string;
  onClose(): void;
  onSaved?(id: string): void;
}) {
  const { t, money } = useI18n();
  const { packs } = useAmount();
  const branch = useBranch();
  const [supplierId, setSupplier] = useState(order?.supplier.id ?? (suppliers.length === 1 ? (suppliers[0]?.id ?? '') : ''));
  const [expectedOn, setExpected] = useState(order?.expectedOn ?? '');
  const [note, setNote] = useState(order?.note ?? '');
  const [lines, setLines] = useState<Line[]>(() =>
    order
      ? order.lines.flatMap((l) => (l.product ? [{ ...l.product, productId: l.productId, qty: l.qty, cost: l.cost }] : []))
      : start.map((p) => ({ productId: p.id, name: p.name, baseUnit: p.baseUnit, packSize: p.packSize, qty: null, cost: null })),
  );
  const save = useAction<{ id?: string }>({
    refresh: [['stock', branch.id]],
    onDone: (r) => {
      onClose();
      if (r.id) onSaved?.(r.id);
    },
  });
  const change = (id: string, patch: Partial<Line>) => setLines((all) => all.map((l) => (l.productId === id ? { ...l, ...patch } : l)));
  const ready = supplierId && lines.length > 0 && lines.every((l) => l.qty && l.cost !== null);
  const submit = () => {
    const body = { supplierId, expectedOn: expectedOn || null, note, lines: lines.map((l) => ({ productId: l.productId, qty: l.qty, cost: l.cost })) };
    if (order) save.run({ method: 'PUT', path: `/v1/branches/${branch.id}/stock/orders/${order.id}`, body: { order: body, version: order.version } });
    else save.run({ path: `/v1/branches/${branch.id}/stock/orders`, body });
  };
  return (
    <Sheet
      open
      wide
      onOpenChange={onClose}
      title={title}
      description={t('stock.order_hint')}
      footer={
        <>
          <p className="mr-auto self-center font-bold">{t('stock.order_total', { total: money(lines.reduce((a, l) => a + (l.cost ?? 0), 0)) })}</p>
          <Button busy={save.busy} disabled={!ready} onClick={submit}>
            {t('stock.save_order')}
          </Button>
        </>
      }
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
          <Field label={t('stock.supplier')}>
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
        <ProductPicker
          label={t('stock.add_line')}
          products={products.filter((p) => !lines.some((l) => l.productId === p.id))}
          onPick={(p) => setLines([...lines, { productId: p.id, name: p.name, baseUnit: p.baseUnit, packSize: p.packSize, qty: null, cost: null }])}
        />
        {lines.length > 0 && (
          <ul className="divide-y divide-border border-y border-border">
            {lines.map((l) => {
              const p = products.find((x) => x.id === l.productId);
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
                    </div>
                    <Button variant="ghost" size="icon" aria-label={t('stock.remove_line', { name: l.name })} onClick={() => setLines(lines.filter((x) => x !== l))}>
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                  <AmountInput label={t('stock.quantity')} value={l.qty} onValue={(qty) => change(l.productId, { qty })} unit={l.baseUnit} packSize={l.packSize} />
                  <Field label={t('stock.line_cost')} className="max-w-60">
                    <MoneyInput value={l.cost} onValue={(cost) => change(l.productId, { cost })} />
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
    </Sheet>
  );
}
