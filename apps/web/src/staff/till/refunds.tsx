import { CircleCheck, Hourglass, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { FormSheet } from '@/components/form-sheet';
import { asTyped, Badge, Button, Choices, Confirm, Empty, Field, Input, Loaded } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { More } from '../more.tsx';
import { useShown } from '../shown.ts';
import { List, Row, Section } from '../stock/parts.tsx';
import { CHANNEL_LABEL, type Channel, useMoneyKeys, useOutletPath, useOutletQuery } from './data.ts';
import { AloneBadge } from './ending.tsx';

interface Refund {
  id: string;
  number: string;
  amount: number;
  /** What leaves the drawer. Different from the amount when cash is rounded. */
  cash: number | null;
  /** Money that arrived after its bill was done. */
  late: number;
  alone: boolean;
  reason: string;
  state: 'pending' | 'succeeded' | 'failed';
  reference: string | null;
  payout: 'original' | 'bank';
  at: number;
  settledAt: number | null;
  approved: boolean;
  mine: boolean;
  invoiceId: string | null;
  invoice: string | null;
  channel: Channel;
  originalReference: string | null;
  client: string | null;
  requestedBy: string | null;
  approvedBy: string | null;
  code: string | null;
}

export default function Refunds() {
  const { t } = useI18n();
  const shown = useShown();
  const query = useOutletQuery<{ refunds: Refund[]; more: boolean; alone: boolean }>('refunds', 'refunds', { shown: shown.n });
  return (
    <>
      <PageHeader title={t('pos.refunds')} description={t('pos.refunds_lead')} />
      <Loaded query={query}>
        {({ refunds, more, alone }) => {
          const asked = refunds.filter((r) => r.state === 'pending' && !r.approved);
          const toSend = refunds.filter((r) => r.state === 'pending' && r.approved);
          const past = refunds.filter((r) => r.state !== 'pending');
          if (!refunds.length) return <Empty title={t('pos.no_refunds')}>{t('pos.no_refunds_hint')}</Empty>;
          return (
            <>
              {asked.length > 0 && (
                <Section title={t('pos.refund_to_approve')}>
                  <List>
                    {asked.map((r) => (
                      <Decide key={r.id} refund={r} alone={alone} />
                    ))}
                  </List>
                </Section>
              )}
              {toSend.length > 0 && (
                <Section title={t('pos.refund_to_send')} hint={t('pos.refund_to_send_hint')}>
                  <List>
                    {toSend.map((r) => (
                      <Send key={r.id} refund={r} />
                    ))}
                  </List>
                </Section>
              )}
              {past.length > 0 && (
                <Section title={t('pos.refund_past')}>
                  <List>
                    {past.map((r) => (
                      <Line
                        key={r.id}
                        refund={r}
                        end={
                          r.state === 'succeeded' ? (
                            <Badge tone="success" icon={CircleCheck}>
                              {t('pos.refund_done')}
                            </Badge>
                          ) : (
                            <Badge icon={XCircle}>{t('pos.refund_declined')}</Badge>
                          )
                        }
                      />
                    ))}
                  </List>
                </Section>
              )}
              <More more={more} shown={shown} busy={query.isPlaceholderData} />
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function Line({ refund: r, end }: { refund: Refund; end: React.ReactNode }) {
  const { t, money, date } = useI18n();
  const { timeZone } = useBranch();
  return (
    <Row
      title={r.client ?? t('pos.counter_sale')}
      detail={
        <>
          <span className="tabular block">
            {r.state === 'succeeded' ? `${r.number}, ` : ''}
            {r.late === 1 && `${t('pos.late_of')} `}
            {r.invoiceId ? (
              <Link className="whitespace-nowrap underline underline-offset-4" to={`/team/till/${r.invoiceId}`}>
                {r.invoice}
              </Link>
            ) : (
              t('pos.deposit_of', { code: r.code ?? '' })
            )}
            {`, ${date(r.settledAt ?? r.at, timeZone, 'short')}`}
          </span>
          <span className="block">{r.reason}</span>
          <span className="block">
            {r.approvedBy ? t('pos.refund_people', { asked: r.requestedBy ?? '', approved: r.approvedBy }) : t('pos.refund_asked_by', { name: r.requestedBy ?? '' })}
          </span>
        </>
      }
      figure={
        <>
          {money(r.amount)}
          <span className="block text-sm font-normal text-muted-foreground">{t(CHANNEL_LABEL[r.channel])}</span>
        </>
      }
      end={
        <>
          {r.alone && <AloneBadge />}
          {end}
        </>
      }
    />
  );
}

function Decide({ refund: r, alone }: { refund: Refund; alone: boolean }) {
  const { t, money } = useI18n();
  const { can } = useSession();
  const at = useOutletPath();
  const [open, setOpen] = useState<'approve' | 'decline' | null>(null);
  const run = useAction({ refresh: useMoneyKeys(), success: null, onDone: () => setOpen(null) });
  const direct = r.channel === 'cash' || r.channel === 'credit';
  return (
    <>
      <Line
        refund={r}
        end={
          can('refunds.approve') && (!r.mine || alone) ? (
            <>
              <Button variant="outline" onClick={() => setOpen('decline')}>
                {t('pos.decline')}
              </Button>
              <Button onClick={() => setOpen('approve')}>{t('pos.approve')}</Button>
            </>
          ) : (
            <Badge tone="attention" icon={Hourglass}>
              {t('pos.waits_other')}
            </Badge>
          )
        }
      />
      <Confirm
        open={open !== null}
        onOpenChange={(o) => !o && setOpen(null)}
        destructive={open === 'decline'}
        title={t(open === 'decline' ? 'pos.decline_title' : 'pos.approve_title', { amount: money(r.amount) })}
        body={t(
          open === 'decline'
            ? 'pos.decline_body'
            : r.channel === 'cash'
              ? (r.cash ?? r.amount) === r.amount
                ? 'pos.approve_cash'
                : 'pos.approve_cash_rounded'
              : direct
                ? 'pos.approve_credit'
                : 'pos.approve_digital',
          { amount: money(r.cash ?? r.amount) },
        )}
        action={t(open === 'decline' ? 'pos.decline' : 'pos.approve')}
        busy={run.busy}
        onConfirm={() => run.run({ path: at(`refunds/${r.id}/decide`), body: { approve: open === 'approve' } })}
      />
    </>
  );
}

function Send({ refund: r }: { refund: Refund }) {
  const { t, money } = useI18n();
  const { can } = useSession();
  const at = useOutletPath();
  const [open, setOpen] = useState<'sent' | 'failed' | null>(null);
  const [reference, setReference] = useState('');
  const [via, setVia] = useState<'original' | 'bank'>('original');
  const run = useAction({ refresh: useMoneyKeys(), onDone: () => setOpen(null) });
  return (
    <>
      <Line
        refund={r}
        end={
          can('tenders.verify') && (
            <>
              <Button variant="outline" onClick={() => setOpen('failed')}>
                {t('pos.send_failed')}
              </Button>
              <Button onClick={() => setOpen('sent')}>{t('pos.record_sent')}</Button>
            </>
          )
        }
      />
      {open === 'sent' && (
        <FormSheet
          title={t('pos.record_sent')}
          description={t('pos.record_sent_hint', { amount: money(r.amount) })}
          action={t('pos.record_sent')}
          busy={run.busy}
          onClose={() => setOpen(null)}
          onSave={() => run.run({ path: at(`refunds/${r.id}/payout`), body: { sent: true, reference: reference.trim(), via } })}
        >
          {r.originalReference && <p>{t('pos.original_reference', { ref: r.originalReference })}</p>}
          <Choices
            label={t('pos.sent_through')}
            value={via}
            onValue={(v) => setVia(v)}
            options={[
              { value: 'original', label: t(CHANNEL_LABEL[r.channel]), hint: t('pos.sent_original') },
              ...(r.channel === 'transfer' ? [] : [{ value: 'bank' as const, label: t('pos.transfer'), hint: t('pos.sent_bank') }]),
            ]}
          />
          <Field label={t('pos.refund_reference')} needed={reference.trim().length < 4 && t('common.wrong.short', { n: 4 })}>
            <Input {...asTyped} maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} />
          </Field>
        </FormSheet>
      )}
      <Confirm
        open={open === 'failed'}
        onOpenChange={(o) => !o && setOpen(null)}
        title={t('pos.send_failed')}
        body={t('pos.send_failed_body')}
        action={t('pos.send_failed')}
        busy={run.busy}
        onConfirm={() => run.run({ path: at(`refunds/${r.id}/payout`), body: { sent: false } })}
      />
    </>
  );
}
