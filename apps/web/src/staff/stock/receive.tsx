import { Check } from 'lucide-react';
import { type FormEvent, type MouseEvent, useState } from 'react';
import { asTyped, Button, Field, Input, MoneyInput, Note, Sheet, Textarea } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import type { Order } from './order-parts.tsx';
import { AmountInput, useAmount } from './parts.tsx';

interface Row {
  key: string;
  productId: string;
  qty: number | null;
  cost: number | null;
  /** Once typed by hand, the cost no longer follows the quantity. */
  ownCost: boolean;
  lotCode: string;
  expiresOn: string;
}

/** Count what is in the box. Lines left empty stay due. */
export function ReceiveForm({ order, onClose }: { order: Order; onClose(): void }) {
  const { t } = useI18n();
  const { packs } = useAmount();
  const branch = useBranch();
  const due = order.lines.filter((l) => l.due > 0 && l.product);
  const blank = (productId: string): Row => ({ key: crypto.randomUUID(), productId, qty: null, cost: null, ownCost: false, lotCode: '', expiresOn: '' });
  const [rows, setRows] = useState<Row[]>(() => due.map((l) => blank(l.productId)));
  const [reference, setReference] = useState('');
  const [invoiceReference, setInvoice] = useState('');
  const [discrepancy, setDiscrepancy] = useState('');
  const save = useAction({ refresh: [['stock', branch.id]], success: 'stock.received_done', onDone: onClose });
  /** Fill in a line that arrived complete. A new key lets the boxes start from the new amount. */
  const allHere = (e: MouseEvent<HTMLElement>, l: Order['lines'][number], old: Row) => {
    // The button goes away, so focus stays with the product.
    e.currentTarget.closest('fieldset')?.focus({ preventScroll: true });
    setRows((all) =>
      all.map((r) => (r.key === old.key ? { ...r, key: crypto.randomUUID(), qty: l.due, ...(r.ownCost ? {} : { cost: Math.round((l.cost * l.due) / l.qty) }) } : r)),
    );
  };
  const change = (key: string, patch: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const filled = rows.filter((r) => r.qty);
  const over = due.filter((l) => rows.reduce((a, r) => a + (r.productId === l.productId ? (r.qty ?? 0) : 0), 0) > l.due);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.run({
      path: `/v1/branches/${branch.id}/stock/orders/${order.id}/receive`,
      body: {
        reference,
        invoiceReference,
        discrepancy,
        version: order.version,
        lines: filled.map((r) => ({ productId: r.productId, qty: r.qty, cost: r.cost, lotCode: r.lotCode, expiresOn: r.expiresOn || null })),
      },
    });
  };
  return (
    <Sheet
      open
      wide
      onOpenChange={onClose}
      title={t('stock.receive')}
      description={t('stock.receive_hint')}
      footer={
        <Button type="submit" form="receive" busy={save.busy} disabled={filled.length === 0 || over.length > 0}>
          {t('stock.receive_save')}
        </Button>
      }
    >
      <form id="receive" onSubmit={submit} className="grid gap-6">
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t('stock.reference')} hint={t('stock.reference_hint')}>
            <Input {...asTyped} required maxLength={60} value={reference} onChange={(e) => setReference(e.target.value)} />
          </Field>
          <Field label={t('stock.invoice_reference')} optional>
            <Input maxLength={60} value={invoiceReference} onChange={(e) => setInvoice(e.target.value)} />
          </Field>
        </div>
        {due.map((l) => {
          const p = l.product;
          if (!p) return null;
          const mine = rows.filter((r) => r.productId === l.productId);
          return (
            <fieldset key={l.productId} tabIndex={-1} className="border-t border-border pt-4 focus:outline-none">
              <legend className="sr-only">{p.name}</legend>
              <h3>{p.name}</h3>
              <p className="mb-3 text-muted-foreground">{t('stock.due_amount', { amount: packs(l.due, p.baseUnit, p.packSize) })}</p>
              {mine[0] && mine.length === 1 && !mine[0].qty && (
                <Button variant="outline" className="mb-4" onClick={(e) => mine[0] && allHere(e, l, mine[0])}>
                  <Check aria-hidden /> {t('stock.all_arrived')}
                </Button>
              )}
              {mine.map((r, i) => (
                <div key={r.key} className={i ? 'mt-4 grid gap-4 border-t border-dashed border-border pt-4' : 'grid gap-4'}>
                  <AmountInput
                    label={t('stock.arrived')}
                    value={r.qty}
                    unit={p.baseUnit}
                    packSize={p.packSize}
                    onValue={(qty) => change(r.key, { qty, ...(r.ownCost ? {} : { cost: qty === null ? null : Math.round((l.cost * qty) / l.qty) }) })}
                  />
                  {r.qty ? (
                    <div className="grid gap-4 sm:grid-cols-3">
                      <Field label={t('stock.lot_code')} optional={!p.lotTracked}>
                        <Input required={p.lotTracked} maxLength={60} value={r.lotCode} onChange={(e) => change(r.key, { lotCode: e.target.value })} />
                      </Field>
                      <Field label={t('stock.expiry')} optional>
                        <Input type="date" value={r.expiresOn} onChange={(e) => change(r.key, { expiresOn: e.target.value })} />
                      </Field>
                      <Field label={t('stock.cost')} optional hint={t('stock.cost_empty')}>
                        <MoneyInput value={r.cost} onValue={(cost) => change(r.key, { cost, ownCost: true })} />
                      </Field>
                    </div>
                  ) : null}
                </div>
              ))}
              {over.includes(l) && (
                <Note tone="destructive" live className="mt-3">
                  {t('stock.over_due')}
                </Note>
              )}
              {mine.some((r) => r.qty) && (
                <Button variant="outline" className="mt-3" onClick={() => setRows([...rows, blank(l.productId)])}>
                  {t('stock.another_lot')}
                </Button>
              )}
            </fieldset>
          );
        })}
        <Field label={t('stock.discrepancy')} optional hint={t('stock.discrepancy_hint')}>
          <Textarea maxLength={300} value={discrepancy} onChange={(e) => setDiscrepancy(e.target.value)} />
        </Field>
      </form>
    </Sheet>
  );
}
