import { CircleSlash, Undo2, UserRound } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Choices, Field, MoneyInput, Note } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { CHANNEL_LABEL, type Ending, type IssuedSale, useMoneyKeys, useOutletPath } from './data.ts';
import { FormSheet } from './draft-sheets.tsx';
import { MerchantCheck } from './pay.tsx';
import { ReasonSheet } from './reason-sheet.tsx';

/** One person did both halves of something that normally takes two. */
export function AloneBadge() {
  const { t } = useI18n();
  return <Badge icon={UserRound}>{t('fin.done_alone')}</Badge>;
}

/** Someone asked to cancel the sale or to give up the rest, and it waits for a second person. */
export function EndRequest({ sale: s }: { sale: IssuedSale }) {
  const { t } = useI18n();
  const { can } = useSession();
  const at = useOutletPath();
  const run = useAction({ refresh: useMoneyKeys() });
  const asked = s.voidRequest;
  if (!asked) return null;
  const isVoid = asked.kind === 'void';
  return (
    <Note
      tone="attention"
      className="mb-6"
      title={t(isVoid ? 'pos.void_waits' : 'pos.write_off_waits')}
      action={
        <span className="flex flex-wrap gap-2">
          {can('refunds.approve') && (!asked.mine || asked.alone) && (
            <Button variant="destructive" busy={run.busy} onClick={() => run.run({ path: at(`sales/${s.id}/${isVoid ? 'void' : 'write-off'}`), body: { version: s.version } })}>
              {t(isVoid ? 'pos.void_approve' : 'pos.write_off_approve')}
            </Button>
          )}
          {can('pos.sell') && (
            <Button variant="outline" busy={run.busy} onClick={() => run.run({ path: at(`sales/${s.id}/void-request`), body: { version: s.version, reason: null } })}>
              {t(!asked.mine && can('refunds.approve') ? 'fin.reject' : 'pos.void_withdraw')}
            </Button>
          )}
        </span>
      }
    >
      {asked.reason}
    </Note>
  );
}

/** How a sale ended that was not paid in full. */
export function Ended({ sale: s }: { sale: IssuedSale }) {
  const { t } = useI18n();
  if (!s.closed) return null;
  return (
    <Note className="mb-6" title={t(s.closed.kind === 'void' ? 'pos.closed_void' : 'pos.written_off')}>
      {s.closed.reason}
      {s.closed.alone && <span className="block">{t('pos.alone')}</span>}
    </Note>
  );
}

/** What can be asked for while a bill is still open. */
export function EndButtons({ sale: s }: { sale: IssuedSale }) {
  const { t } = useI18n();
  const at = useOutletPath();
  const [as, setAs] = useState<Ending | null>(null);
  if ((s.state !== 'issued' && s.state !== 'partially_paid') || s.voidRequest) return null;
  const empty = s.totals.paid === s.totals.refunded && !s.refundRequests.some((r) => r.state === 'pending');
  const prepaid = s.lines.some((l) => l.kind === 'package' || l.kind === 'membership' || l.kind === 'gift');
  return (
    <>
      {empty && (
        <Button variant="outline" onClick={() => setAs('void')}>
          <Undo2 aria-hidden /> {t('pos.void')}
        </Button>
      )}
      {!prepaid && (
        <Button variant="outline" onClick={() => setAs('write_off')}>
          <CircleSlash aria-hidden /> {t('pos.write_off')}
        </Button>
      )}
      {!empty && <p className="text-sm text-muted-foreground">{t('pos.void_after_refund')}</p>}
      {as && (
        <ReasonSheet
          title={t(as === 'void' ? 'pos.void' : 'pos.write_off')}
          description={t(as === 'void' ? 'pos.void_hint' : 'pos.write_off_hint')}
          action={t(as === 'void' ? 'pos.void_request' : 'pos.write_off_request')}
          path={at(`sales/${s.id}/void-request`)}
          body={(reason) => ({ version: s.version, reason, as })}
          onClose={() => setAs(null)}
        />
      )}
    </>
  );
}

/** Money that arrived when the bill had no room for it any more. It is kept apart until it goes back. */
export function LateSheet({ sale: s, tenderId, onClose }: { sale: IssuedSale; tenderId: string | null; onClose(): void }) {
  const { t } = useI18n();
  const at = useOutletPath();
  const waiting = s.allPayments.find((p) => p.id === tenderId);
  const [channel, setChannel] = useState<'transfer' | 'qris' | 'card'>((waiting?.channel as 'qris' | undefined) ?? 'transfer');
  const [amount, setAmount] = useState<number | null>(waiting?.amount ?? null);
  const [reference, setReference] = useState('');
  const [seen, setSeen] = useState(false);
  const save = useAction({ refresh: useMoneyKeys(), success: 'pos.late_saved', onDone: onClose });
  return (
    <FormSheet
      title={t('pos.late')}
      description={t('pos.late_hint')}
      action={t('pos.late_save')}
      busy={save.busy}
      disabled={!amount || !seen || reference.trim().length < 4}
      onClose={onClose}
      onSave={() => save.run({ path: at(`sales/${s.id}/late-payment`), body: { channel, amount, reference: reference.trim(), seenInMerchantRecord: true, tenderId } })}
    >
      <Choices
        layout="chips"
        label={t('pos.paid_by')}
        value={channel}
        onValue={(c) => {
          setChannel(c);
          setSeen(false);
        }}
        options={(['transfer', 'qris', 'card'] as const).map((c) => ({ value: c, label: t(CHANNEL_LABEL[c]) }))}
      />
      <Field label={t('pos.amount_received')}>
        <MoneyInput value={amount} onValue={setAmount} />
      </Field>
      <MerchantCheck channel={channel} reference={reference} onReference={setReference} seen={seen} onSeen={setSeen} />
    </FormSheet>
  );
}
