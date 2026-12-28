import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { LoadedPage } from '@/components/page';
import { Button, Confirm, Facts, Field, Note, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { OrderForm } from './order-form.tsx';
import { type Order, OrderBadge } from './order-parts.tsx';
import { BackLink, List, Row, Section, useAmount } from './parts.tsx';
import { ReceiveForm } from './receive.tsx';
import { SendOrder } from './send-order.tsx';

export default function OrderPage() {
  const { orderId = '' } = useParams();
  const branch = useBranch();
  const { t } = useI18n();
  const query = useQuery({ queryKey: ['stock', branch.id, 'order', orderId], queryFn: () => get<Order>(`/v1/branches/${branch.id}/stock/orders/${orderId}`) });
  return (
    <LoadedPage query={query} title={t('stock.purchases')} back={<BackLink to="/team/purchases">{t('stock.purchases')}</BackLink>}>
      {(o) => <View o={o} />}
    </LoadedPage>
  );
}

function View({ o }: { o: Order }) {
  const { t, money, date, localDate } = useI18n();
  const { packs } = useAmount();
  const { can } = useSession();
  const branch = useBranch();
  const [open, setOpen] = useState<'edit' | 'receive' | 'finish' | 'send' | null>(null);
  const [reason, setReason] = useState('');
  const refresh = [['stock', branch.id]];
  const approve = useAction({ refresh, success: 'stock.order_approved_done' });
  const finish = useAction({ refresh, onDone: () => setOpen(null) });
  const path = `/v1/branches/${branch.id}/stock/orders/${o.id}`;
  const waiting = o.state === 'approved' || o.state === 'partial';
  const finishLabel = o.state === 'partial' ? t('stock.close_order') : t('stock.cancel_order');
  return (
    <>
      <PageHeader
        back={<BackLink to="/team/purchases">{t('stock.purchases')}</BackLink>}
        title={t('stock.order_title', { number: o.number })}
        description={o.supplier.name}
        actions={
          <>
            {o.state === 'draft' && (
              <Button variant="outline" onClick={() => setOpen('edit')}>
                {t('stock.edit_order')}
              </Button>
            )}
            {o.state === 'draft' && can('stock.approve') && o.mayApprove && (
              <Button busy={approve.busy} onClick={() => approve.run({ path: `${path}/approve`, body: { version: o.version } })}>
                {t('stock.approve_order')}
              </Button>
            )}
            {waiting && <Button onClick={() => setOpen('receive')}>{t('stock.receive')}</Button>}
          </>
        }
      />
      {o.state === 'draft' && !(can('stock.approve') && o.mayApprove) && <Note className="mb-6">{t('stock.waits_approval')}</Note>}
      {o.state === 'approved' && !o.sentAt && (
        <Note
          tone="attention"
          className="mb-6"
          title={t('stock.not_sent')}
          action={
            <Button variant="outline" onClick={() => setOpen('send')}>
              {t('stock.send_order')}
            </Button>
          }
        >
          {t('stock.not_sent_hint')}
        </Note>
      )}
      <div className="grid gap-x-10 lg:grid-cols-[1fr_20rem]">
        <div className="min-w-0">
          <Section title={t('stock.ordered')}>
            <List label={t('stock.ordered')}>
              {o.lines.map((l) => {
                const p = l.product;
                if (!p) return null;
                return (
                  <Row
                    key={l.productId}
                    title={p.name}
                    detail={
                      <>
                        {packs(l.qty, p.baseUnit, p.packSize)}
                        {o.state !== 'draft' && o.state !== 'cancelled' && (
                          <span className={l.due > 0 ? 'block font-bold text-attention' : 'block'}>
                            {l.due > 0 ? t('stock.due_amount', { amount: packs(l.due, p.baseUnit, p.packSize) }) : t('stock.complete')}
                          </span>
                        )}
                      </>
                    }
                    end={<span className="tabular font-bold">{money(l.cost)}</span>}
                  />
                );
              })}
            </List>
          </Section>
          {o.receipts.length > 0 && (
            <Section title={t('stock.deliveries')}>
              <List>
                {o.receipts.map((r) => (
                  <Row
                    key={r.id}
                    title={t('stock.delivery_note', { reference: r.reference })}
                    detail={
                      <>
                        {t('stock.received_by', { date: date(r.at, branch.timeZone), name: r.receivedBy ?? '' })}
                        {r.invoiceReference && <span className="block">{t('stock.supplier_invoice', { reference: r.invoiceReference })}</span>}
                        {r.lines.map((l) => {
                          const p = o.lines.find((x) => x.productId === l.productId)?.product;
                          return p ? (
                            <span key={`${l.productId}${l.lotCode}`} className="block">
                              {t('stock.delivery_line', { name: p.name, amount: packs(l.qty, p.baseUnit, p.packSize), lot: l.lotCode })}
                              {l.cost === null && ` · ${t('stock.cost_missing')}`}
                            </span>
                          ) : null;
                        })}
                        {r.discrepancy && <span className="mt-1 block font-bold text-foreground">{r.discrepancy}</span>}
                      </>
                    }
                    end={r.lines.every((l) => l.cost !== null) && <span className="tabular font-bold">{money(r.total)}</span>}
                  />
                ))}
              </List>
            </Section>
          )}
        </div>
        <aside aria-label={t('desk.summary')} className="order-first mb-6 lg:order-none">
          <div className="mb-4">
            <OrderBadge state={o.state} />
          </div>
          <Facts
            items={[
              { key: 'total', label: t('common.total'), value: money(o.total) },
              ...(o.expectedOn ? [{ key: 'exp', label: t('stock.expected_on'), value: localDate(o.expectedOn) }] : []),
              { key: 'by', label: t('stock.written_by'), value: o.createdBy },
              ...(o.approvedBy ? [{ key: 'ap', label: t('stock.approved_by'), value: o.approvedBy }] : []),
              ...(o.sentAt ? [{ key: 's', label: t('stock.sent_on'), value: date(o.sentAt, branch.timeZone) }] : []),
              ...(o.supplier.contact ? [{ key: 'c', label: t('stock.supplier_contact'), value: o.supplier.contact }] : []),
              ...(o.supplier.terms ? [{ key: 't', label: t('stock.supplier_terms'), value: o.supplier.terms }] : []),
              ...(o.note ? [{ key: 'n', label: t('common.note'), value: <span className="whitespace-pre-line">{o.note}</span> }] : []),
            ]}
          />
          <div className="mt-5 flex flex-wrap gap-2 empty:hidden">
            {(o.state === 'partial' || (waiting && o.sentAt)) && (
              <Button variant="outline" onClick={() => setOpen('send')}>
                {t('stock.send_again')}
              </Button>
            )}
            {(waiting || o.state === 'draft') && (
              <Button variant="outline" onClick={() => setOpen('finish')}>
                {finishLabel}
              </Button>
            )}
          </div>
        </aside>
      </div>
      {open === 'edit' && <OrderForm order={o} onClose={() => setOpen(null)} />}
      {open === 'send' && <SendOrder o={o} onClose={() => setOpen(null)} />}
      {open === 'receive' && <ReceiveForm order={o} onClose={() => setOpen(null)} />}
      <Confirm
        open={open === 'finish'}
        onOpenChange={() => setOpen(null)}
        title={finishLabel}
        body={o.state === 'partial' ? t('stock.close_order_hint') : t('stock.cancel_order_hint')}
        action={finishLabel}
        busy={finish.busy}
        onConfirm={() => reason.trim() && finish.run({ path: `${path}/finish`, body: { version: o.version, reason } })}
      >
        <Field label={t('common.reason')} error={open === 'finish' && !reason.trim() ? t('stock.reason_needed') : undefined}>
          <Textarea maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </Confirm>
    </>
  );
}
