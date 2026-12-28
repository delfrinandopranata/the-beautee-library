import { useState } from 'react';
import { FormSheet } from '@/components/form-sheet';
import { Button, Field, Input, Loaded, MoneyInput, Note, Sheet } from '@/components/ui';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { CHANNEL_LABEL, type Channel, type IssuedSale, type LineKind, useMoneyKeys, useOutletPath, useOutletQuery } from './data.ts';

interface Refundable {
  lines: { id: string; kind: LineKind; title: Bilingual; qty: number; left: number; whole: boolean }[];
  tip: number;
  payments: { id: string; channel: Channel; reference: string | null; refundable: number }[];
}

/** Fill payments in order until the amount is covered. */
export function spreadOver(amount: number, payments: readonly { id: string; refundable: number }[]): Record<string, number> {
  let left = amount;
  return Object.fromEntries(
    payments.map((p) => {
      const part = Math.min(left, p.refundable);
      left -= part;
      return [p.id, part];
    }),
  );
}

export function RefundSheet({ sale, onClose }: { sale: IssuedSale; onClose(): void }) {
  const { t } = useI18n();
  const query = useOutletQuery<Refundable>(`refundable:${sale.id}`, `sales/${sale.id}/refundable`);
  if (query.data) return <Form saleId={sale.id} data={query.data} onClose={onClose} />;
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={t('pos.refund')}>
      <Loaded query={query}>{() => null}</Loaded>
    </Sheet>
  );
}

function Form({ saleId, data, onClose }: { saleId: string; data: Refundable; onClose(): void }) {
  const { t, pick, money } = useI18n();
  const at = useOutletPath();
  const [amounts, setAmounts] = useState<Record<string, number | null>>({});
  const [restock, setRestock] = useState<Record<string, string>>({});
  const [tip, setTip] = useState<number | null>(null);
  const [parts, setParts] = useState<Record<string, number | null> | null>(null);
  const [reason, setReason] = useState('');
  const send = useAction({ refresh: useMoneyKeys(), success: 'pos.refund_requested', onDone: onClose });
  const lines = data.lines.filter((l) => l.left > 0);
  const total = lines.reduce((a, l) => a + (amounts[l.id] ?? 0), 0) + (tip ?? 0);
  const most = data.payments.reduce((a, p) => a + p.refundable, 0);
  const split = parts ?? spreadOver(total, data.payments);
  const covered = Object.values(split).reduce<number>((a, v) => a + (v ?? 0), 0);
  const over = lines.some((l) => (amounts[l.id] ?? 0) > l.left) || (tip ?? 0) > data.tip || data.payments.some((p) => (split[p.id] ?? 0) > p.refundable);
  const back = lines.filter((l) => l.kind === 'product' && (amounts[l.id] ?? 0) > 0 && Number(restock[l.id]) > 0);
  const everything = lines.reduce((a, l) => a + l.left, 0) + data.tip;
  // Changing what is refunded starts the split over payments again.
  const set = (id: string, v: number | null) => {
    setAmounts({ ...amounts, [id]: v });
    setParts(null);
  };
  return (
    <FormSheet
      title={t('pos.refund')}
      description={t('pos.refund_hint')}
      action={t('pos.refund_request', { amount: money(total) })}
      busy={send.busy}
      disabled={total === 0 || total > most || covered !== total || over}
      onClose={onClose}
      onSave={() =>
        send.run({
          path: at(`sales/${saleId}/refunds`),
          body: {
            lines: lines.flatMap((l) => (amounts[l.id] ? [{ lineId: l.id, amount: amounts[l.id] }] : [])),
            tip: tip ?? 0,
            parts: data.payments.flatMap((p) => (split[p.id] ? [{ tenderId: p.id, amount: split[p.id] }] : [])),
            restock: back.map((l) => ({ lineId: l.id, qty: Number(restock[l.id]) })),
            reason: reason.trim(),
          },
        })
      }
    >
      {lines.length + (data.tip > 0 ? 1 : 0) > 1 && everything <= most && (
        <Button
          variant="outline"
          className="justify-self-start"
          disabled={total === everything}
          onClick={() => {
            setAmounts(Object.fromEntries(lines.map((l) => [l.id, l.left])));
            setTip(data.tip || null);
            setParts(null);
          }}
        >
          {t('pos.refund_everything', { amount: money(everything) })}
        </Button>
      )}
      {lines.map((l) => (
        <div key={l.id} className="grid gap-3 border-b border-border pb-4">
          <Field
            label={pick(l.title)}
            hint={t(l.whole ? 'pos.refund_whole' : 'pos.refund_left', { amount: money(l.left) })}
            error={(amounts[l.id] ?? 0) > l.left ? t('error.refund_exceeds_line') : undefined}
          >
            <MoneyInput value={amounts[l.id] ?? null} onValue={(v) => set(l.id, v)} />
          </Field>
          <button type="button" className="min-h-6 justify-self-start text-left font-bold text-primary underline underline-offset-4" onClick={() => set(l.id, l.left)}>
            {t('pos.refund_all_of', { item: pick(l.title) })}
          </button>
          {l.kind === 'product' && (amounts[l.id] ?? 0) > 0 && (
            <Field label={t('pos.back_on_shelf')} hint={t('pos.back_on_shelf_hint', { n: l.qty })}>
              <Input
                inputMode="numeric"
                className="max-w-24"
                value={restock[l.id] ?? ''}
                onChange={(e) => setRestock({ ...restock, [l.id]: e.target.value.replace(/\D/g, '').slice(0, 2) })}
              />
            </Field>
          )}
        </div>
      ))}
      {data.tip > 0 && (
        <Field label={t('pos.tip')} hint={t('pos.refund_left', { amount: money(data.tip) })}>
          <MoneyInput
            value={tip}
            onValue={(v) => {
              setTip(v);
              setParts(null);
            }}
          />
        </Field>
      )}
      {data.payments.length > 1 && total > 0 && (
        <fieldset className="grid gap-3">
          <legend className="mb-1 font-bold">{t('pos.refund_through')}</legend>
          {data.payments.map((p) => (
            <Field
              key={p.id}
              label={p.reference ? `${t(CHANNEL_LABEL[p.channel])}, ${p.reference}` : t(CHANNEL_LABEL[p.channel])}
              hint={t('pos.refund_left', { amount: money(p.refundable) })}
            >
              <MoneyInput value={split[p.id] || null} onValue={(v) => setParts({ ...split, [p.id]: v })} />
            </Field>
          ))}
        </fieldset>
      )}
      {total > most && <Note tone="attention">{t('error.refund_exceeds_collected')}</Note>}
      {total > 0 && total <= most && covered !== total && <Note tone="attention">{t('error.refund_parts_differ')}</Note>}
      <Field label={t('common.reason')} needed={!reason.trim() && t('common.wrong.missing')}>
        <Input maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormSheet>
  );
}
