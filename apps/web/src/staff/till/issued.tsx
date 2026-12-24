import { CircleCheck, Clock, Printer, RotateCcw, TriangleAlert, Undo2, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Field, Input, Note } from '@/components/ui';
import { type MessageKey, useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { BackLink, List, Row, Section } from '../stock/parts.tsx';
import { CHANNEL_LABEL, type Channel, type IssuedSale, useMoneyKeys, useOutletPath } from './data.ts';
import { FormSheet } from './draft-sheets.tsx';
import type { GiftCode } from './gift-codes.tsx';
import { PaySheet, VerifySheet } from './pay.tsx';
import { RefundSheet } from './refund-sheet.tsx';
import { Totals } from './totals.tsx';

const WAYS: readonly Channel[] = ['cash', 'qris', 'transfer', 'card', 'credit'];

/** An invoice after it was issued. It never changes: payments, refunds and voids are added next to it. */
export function IssuedPage({ sale: s, onGifts }: { sale: IssuedSale; onGifts(g: GiftCode[] | undefined): void }) {
  const { t, pick, money, localDate, date, time } = useI18n();
  const { can } = useSession();
  const at = useOutletPath();
  const refresh = useMoneyKeys();
  const [way, setWay] = useState<Channel | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'refund' | 'void' | null>(null);
  const [dispute, setDispute] = useState<{ id: string; open: boolean } | null>(null);
  const cancel = useAction({ refresh, success: 'pos.payment_cancelled' });
  const withdraw = useAction({ refresh });
  const zone = s.snapshot.branch.timeZone;
  const owes = s.state === 'issued' || s.state === 'partially_paid';
  const sells = can('pos.sell');
  const pending = s.allPayments.filter((p) => p.state === 'pending');
  const done = s.allPayments.filter((p) => p.state !== 'pending' && p.state !== 'failed');
  const pendingRefunds = s.refundRequests.filter((r) => r.state === 'pending');
  const STATE: Record<IssuedSale['state'], MessageKey> = {
    issued: 'pos.state.issued',
    partially_paid: 'pos.state.partially_paid',
    settled: 'pos.state.settled',
    void: 'pos.state.void',
  };

  return (
    <>
      <PageHeader
        back={<BackLink to="/team/till">{t('pos.title')}</BackLink>}
        title={s.number}
        description={[s.client?.name ?? t('pos.counter_sale'), localDate(s.date), s.snapshot.visitCode].filter(Boolean).join(', ')}
        actions={
          <Button asChild variant="outline">
            <Link to={`/team/till/${s.id}/receipt`}>
              <Printer aria-hidden /> {t('pos.receipt')}
            </Link>
          </Button>
        }
      />
      <div className="grid gap-8 lg:grid-cols-[1fr_22rem] lg:items-start">
        <div className="min-w-0">
          <div className="mb-5">
            <Badge
              tone={s.state === 'settled' ? 'success' : s.state === 'void' ? 'destructive' : 'attention'}
              icon={s.state === 'settled' ? CircleCheck : s.state === 'void' ? Undo2 : Clock}
            >
              {t(STATE[s.state])}
            </Badge>
          </div>
          {s.payer && <Note className="mb-6">{t('pos.group_payer', { payer: s.payer.name })}</Note>}
          {s.voidRequest && (
            <Note
              tone="attention"
              className="mb-6"
              title={t('pos.void_waits')}
              action={
                <span className="flex flex-wrap gap-2">
                  {can('refunds.approve') && !s.voidRequest.mine && (
                    <Button variant="destructive" busy={withdraw.busy} onClick={() => withdraw.run({ path: at(`sales/${s.id}/void`), body: { version: s.version } })}>
                      {t('pos.void_approve')}
                    </Button>
                  )}
                  {sells && (
                    <Button
                      variant="outline"
                      busy={withdraw.busy}
                      onClick={() => withdraw.run({ path: at(`sales/${s.id}/void-request`), body: { version: s.version, reason: null } })}
                    >
                      {t('pos.void_withdraw')}
                    </Button>
                  )}
                </span>
              }
            >
              {s.voidRequest.reason}
            </Note>
          )}
          {owes && sells && !s.voidRequest && (
            <Section title={t('pos.take_payment', { amount: money(s.totals.due) })}>
              <div className="flex flex-wrap gap-2">
                {WAYS.map((w) => (
                  <Button key={w} size="lg" variant={w === 'cash' ? 'default' : 'outline'} onClick={() => setWay(w)}>
                    {t(CHANNEL_LABEL[w])}
                  </Button>
                ))}
              </div>
            </Section>
          )}
          {pending.length > 0 && (
            <Section title={t('pos.to_check')} hint={t('pos.to_check_hint')}>
              <List>
                {pending.map((p) => (
                  <Row
                    key={p.id}
                    title={t(CHANNEL_LABEL[p.channel])}
                    detail={<span className="tabular">{time(p.at, zone)}</span>}
                    end={
                      <>
                        <span className="tabular font-bold">{money(p.amount)}</span>
                        {can('tenders.verify') && owes && <Button onClick={() => setChecking(p.id)}>{t('pos.check_payment')}</Button>}
                        {sells && (
                          <Button
                            variant="ghost"
                            size="icon"
                            busy={cancel.busy}
                            aria-label={t('pos.cancel_payment', { way: t(CHANNEL_LABEL[p.channel]) })}
                            onClick={() => cancel.run({ path: at(`sales/${s.id}/tenders/${p.id}/cancel`) })}
                          >
                            <X aria-hidden />
                          </Button>
                        )}
                      </>
                    }
                  />
                ))}
              </List>
            </Section>
          )}
          <Section title={t('pos.items')}>
            <List>
              {s.lines.map((l) => (
                <Row
                  key={l.id}
                  title={pick(l.title)}
                  detail={
                    <span className="tabular">
                      {l.prepaid ? t('pos.from_package') : l.qty > 1 ? `${l.qty} × ${money(l.unitPrice)}` : null}
                      {l.discount > 0 && <span className="block">{t('pos.after_discount', { amount: money(l.discount) })}</span>}
                    </span>
                  }
                  end={<span className="tabular font-bold">{money(l.net)}</span>}
                />
              ))}
            </List>
          </Section>
          {done.length > 0 && (
            <Section title={t('pos.payments')}>
              <List>
                {done.map((p) => (
                  <Row
                    key={p.id}
                    title={t(p.deposit ? 'pos.deposit_by' : CHANNEL_LABEL[p.channel], { way: t(CHANNEL_LABEL[p.channel]) })}
                    detail={
                      <span className="tabular">
                        {date(p.at, zone, 'short')} {time(p.at, zone)}
                        {p.reference && <span className="block break-all">{t('pos.reference_is', { ref: p.reference })}</span>}
                        {p.change !== null && p.change > 0 && <span className="block">{t('pos.change_was', { given: money(p.given ?? 0), change: money(p.change) })}</span>}
                      </span>
                    }
                    end={
                      <>
                        {p.state === 'disputed' && (
                          <Badge tone="destructive" icon={TriangleAlert}>
                            {t('pos.disputed')}
                          </Badge>
                        )}
                        <span className="tabular font-bold">{money(p.amount)}</span>
                        {can('refunds.approve') && !['cash', 'credit'].includes(p.channel) && (
                          <Button variant="link" onClick={() => setDispute({ id: p.id, open: p.state !== 'disputed' })}>
                            {t(p.state === 'disputed' ? 'pos.dispute_close' : 'pos.dispute')}
                          </Button>
                        )}
                      </>
                    }
                  />
                ))}
              </List>
            </Section>
          )}
          {s.refunds.length > 0 && (
            <Section title={t('pos.credit_notes')}>
              <List>
                {s.refunds.map((r) => (
                  <Row
                    key={r.id}
                    title={r.number}
                    detail={`${date(r.at, zone, 'short')} ${time(r.at, zone)}`}
                    end={<span className="tabular font-bold">−{money(r.amount)}</span>}
                  />
                ))}
              </List>
            </Section>
          )}
          {pendingRefunds.length > 0 && (
            <Note
              action={
                <Button asChild variant="outline">
                  <Link to="/team/refunds">{t('pos.see_refunds')}</Link>
                </Button>
              }
            >
              {t('pos.refund_pending', { amount: money(pendingRefunds.reduce((a, r) => a + r.amount, 0)) })}
            </Note>
          )}
        </div>
        <section aria-labelledby="sum" className="rounded-xl border border-border bg-card p-5 lg:sticky lg:top-24">
          <h2 id="sum" className="mb-3">
            {t('pos.summary')}
          </h2>
          <Totals totals={s.totals} paid={s.totals.paid} promo={s.snapshot.promo} membership={s.snapshot.membership} />
          {s.totals.refunded > 0 && <p className="mt-3 font-bold">{t('pos.refunded_total', { amount: money(s.totals.refunded) })}</p>}
          {sells && (
            <div className="mt-5 grid gap-2">
              {(s.state === 'settled' || s.state === 'partially_paid') && s.totals.paid > s.totals.refunded && (
                <Button variant="outline" onClick={() => setSheet('refund')}>
                  <RotateCcw aria-hidden /> {t('pos.refund')}
                </Button>
              )}
              {s.state === 'issued' && !s.voidRequest && (
                <Button variant="outline" onClick={() => setSheet('void')}>
                  <Undo2 aria-hidden /> {t('pos.void')}
                </Button>
              )}
            </div>
          )}
        </section>
      </div>

      {way && <PaySheet sale={s} way={way} onClose={() => setWay(null)} onGifts={onGifts} onStarted={setChecking} />}
      {checking && pending.some((p) => p.id === checking) && <VerifySheet sale={s} tenderId={checking} onClose={() => setChecking(null)} onGifts={onGifts} />}
      {sheet === 'refund' && <RefundSheet sale={s} onClose={() => setSheet(null)} />}
      {sheet === 'void' && (
        <ReasonSheet
          title={t('pos.void')}
          description={t('pos.void_hint')}
          action={t('pos.void_request')}
          path={at(`sales/${s.id}/void-request`)}
          body={(reason) => ({ version: s.version, reason })}
          onClose={() => setSheet(null)}
        />
      )}
      {dispute && (
        <ReasonSheet
          title={t(dispute.open ? 'pos.dispute' : 'pos.dispute_close')}
          description={t(dispute.open ? 'pos.dispute_hint' : 'pos.dispute_close_hint')}
          action={t(dispute.open ? 'pos.dispute' : 'pos.dispute_close')}
          path={at(`tenders/${dispute.id}/dispute`)}
          body={(note) => ({ open: dispute.open, note })}
          onClose={() => setDispute(null)}
        />
      )}
    </>
  );
}

/** One action that must be explained. */
export function ReasonSheet({
  title,
  description,
  action,
  path,
  body,
  onClose,
}: {
  title: string;
  description?: string;
  action: string;
  path: string;
  body(reason: string): unknown;
  onClose(): void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const run = useAction({ refresh: useMoneyKeys(), onDone: onClose });
  return (
    <FormSheet
      title={title}
      description={description}
      action={action}
      busy={run.busy}
      disabled={!reason.trim()}
      onClose={onClose}
      onSave={() => run.run({ path, body: body(reason.trim()) })}
    >
      <Field label={t('common.reason')}>
        <Input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormSheet>
  );
}
