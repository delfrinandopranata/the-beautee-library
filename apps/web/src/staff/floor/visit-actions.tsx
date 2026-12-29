import { Copy, Share2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CancelReason, said, type Why } from '@/components/cancel-why';
import { FormSheet } from '@/components/form-sheet';
import { Button, Checkbox, Choices, Field, Input, Note, Sheet, Textarea } from '@/components/ui';
import { ApiFailure } from '@/lib/api';
import { cn } from '@/lib/cn';
import { canShare, copyText, shareLink } from '@/lib/device';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { type DeskReadiness, type Outcome, type VisitDetail, visitLists } from './data.ts';

const VERIFIED = ['code', 'phone', 'id_card', 'known'] as const;
export type Verified = (typeof VERIFIED)[number];

/** Check-in asks how the desk knows this is the client. Doing it twice, or on two devices, gives one arrival. */
export function useCheckIn() {
  const b = useBranch();
  const { t } = useI18n();
  const [who, setWho] = useState<{ id: string; name: string } | null>(null);
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  // Back to the button that was pressed, so the keyboard keeps its place in the list.
  useEffect(() => {
    if (!open && opener.current?.isConnected) opener.current.focus();
  }, [open]);
  const a = useAction<{ early: boolean; late: boolean }>({
    refresh: visitLists(b.id),
    success: null,
    onDone: (r) => {
      setOpen(false);
      toast.success(t(r.early ? 'desk.checked_in_early' : r.late ? 'desk.checked_in_late' : 'desk.checked_in'));
    },
  });
  return {
    ask: (id: string, name: string) => {
      opener.current = document.activeElement as HTMLElement | null;
      setWho({ id, name });
      setOpen(true);
    },
    dialog: (
      <Sheet open={open} onOpenChange={setOpen} side="center" title={t('desk.verify', { name: who?.name ?? '' })} description={t('desk.verify_hint')}>
        <div className="grid gap-2">
          {VERIFIED.map((verified) => (
            <Button
              key={verified}
              variant="outline"
              disabled={a.busy}
              className="justify-start"
              onClick={() => who && a.run({ path: `/v1/branches/${b.id}/visits/${who.id}/arrive`, body: { verified } })}
            >
              {t(`desk.verify.${verified}`)}
            </Button>
          ))}
        </div>
      </Sheet>
    ),
  };
}

/** Whether forms are in order. Anything that would stop the start stands out. */
export function FormsLine({ readiness }: { readiness: DeskReadiness }) {
  const { t } = useI18n();
  if (readiness === 'none') return null;
  return <span className={cn('block text-sm', readiness === 'ready' ? 'text-muted-foreground' : 'font-bold text-attention')}>{t(`desk.forms.${readiness}`)}</span>;
}

type Reason = 'client' | 'salon' | 'no_show';

/** What cancelling costs, shown before it is confirmed. */
export function OutcomeText({ outcome, exempt }: { outcome: Outcome; exempt?: boolean }) {
  const { t, money } = useI18n();
  const fee = exempt ? 0 : outcome.fee;
  const back = exempt ? outcome.refundable + outcome.withheld : outcome.refundable;
  const kept = exempt ? 0 : outcome.withheld;
  return (
    <ul className="grid gap-1">
      <li className="font-bold">{fee ? t('desk.fee', { amount: money(fee) }) : t('desk.fee_none')}</li>
      {back > 0 && <li>{t('desk.deposit_back', { amount: money(back) })}</li>}
      {kept > 0 && <li>{t('desk.deposit_kept', { amount: money(kept) })}</li>}
    </ul>
  );
}

export function CloseDialog({ visit: v, reason: initial, onClose, onStale }: { visit: VisitDetail; reason: Reason | null; onClose(): void; onStale(): Promise<unknown> }) {
  const { t, time, money } = useI18n();
  const b = useBranch();
  const { can } = useSession();
  const [reloading, setReloading] = useState(false);
  const [reason, setReason] = useState<Reason>('client');
  const [exempt, setExempt] = useState(false);
  const [note, setNote] = useState('');
  const [why, setWhy] = useState<Why>('unsaid');
  const [changed, setChanged] = useState(false);
  // The fee that waits for a manager's decision.
  const waits = reason === 'salon' ? v.salonWaits : reason === 'client' ? v.clientWaits : 0;
  const save = useAction({
    refresh: visitLists(b.id),
    success: reason === 'no_show' ? 'desk.no_show_done' : waits > 0 ? 'desk.cancel_done_waits' : 'desk.cancel_done',
    onDone: onClose,
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: start fresh each time the dialog opens
  useEffect(() => {
    if (!initial) return;
    setReason(initial);
    setExempt(false);
    setNote('');
    setWhy('unsaid');
    setChanged(false);
    save.reset();
  }, [initial]);
  const outcome = v.outcomes[reason];
  const tooEarly = reason === 'no_show' && Date.now() / 1000 < v.noShowFrom;
  const submit = async () => {
    setChanged(false);
    try {
      await save.runAsync({
        path: `/v1/branches/${b.id}/visits/${v.id}/close`,
        body: { reason, exempt, note: note.trim(), version: v.version, acceptFee: exempt ? 0 : outcome.fee, ...(reason === 'client' ? said(why) : {}) },
      });
    } catch (e) {
      // The new amount is loaded and has to be confirmed again.
      if (e instanceof ApiFailure && ['fee_changed', 'stale_version'].includes(e.code)) {
        setReloading(true);
        await onStale();
        setReloading(false);
        setChanged(true);
      }
    }
  };
  if (initial === null) return null;
  return (
    <FormSheet
      side="center"
      title={t(reason === 'no_show' ? 'desk.no_show' : 'desk.cancel')}
      description={v.client?.name ?? v.code}
      extra={
        <Button variant="outline" onClick={onClose}>
          {t('desk.keep_visit')}
        </Button>
      }
      action={t(reason === 'no_show' ? 'desk.no_show_save' : 'desk.cancel_save')}
      destructive
      busy={save.busy || reloading}
      disabled={tooEarly}
      onClose={onClose}
      onSave={submit}
    >
      {reason !== 'no_show' && (
        <div className="grid gap-2">
          <p className="font-bold">{t('desk.cancel_who')}</p>
          <Choices<Reason>
            label={t('desk.cancel_who')}
            value={reason}
            onValue={setReason}
            options={[
              {
                value: 'client',
                label: t('desk.cancel_client'),
                hint: t(v.clientWaits > 0 ? 'desk.cancel_client_moved' : v.outcomes.client.late ? 'desk.cancel_client_late' : 'desk.cancel_client_hint'),
              },
              { value: 'salon', label: t('desk.cancel_salon'), hint: t(v.salonWaits > 0 ? 'desk.cancel_salon_waits' : 'desk.cancel_salon_hint') },
            ]}
          />
        </div>
      )}
      {tooEarly ? (
        <Note tone="attention">{t('desk.no_show_from', { time: time(v.noShowFrom, v.branch.timeZone) })}</Note>
      ) : waits > 0 ? (
        <Note tone="attention" live title={changed ? t('desk.fee_changed') : undefined}>
          {t('desk.salon_waits', { amount: money(waits) })}
        </Note>
      ) : (
        <Note tone={(exempt ? 0 : outcome.fee) > 0 ? 'attention' : 'info'} live title={changed ? t('desk.fee_changed') : undefined}>
          <OutcomeText outcome={outcome} exempt={exempt} />
        </Note>
      )}
      {can('visits.override') && outcome.fee > 0 && (
        <Checkbox label={t('desk.waive')} hint={t('desk.waive_hint')} checked={exempt} onCheckedChange={(x) => setExempt(x === true)} />
      )}
      {reason === 'client' && v.state !== 'held' && <CancelReason label={t('desk.cancel_why')} value={why} onValue={setWhy} />}
      <Field label={t('common.note')} optional={!exempt} hint={t('desk.close_note_hint')} needed={exempt && !note.trim() && t('common.wrong.missing')}>
        <Textarea maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormSheet>
  );
}

/** Copy and share a private address. The address itself is shown so it can be read out or typed. */
export function LinkBox({ path, label }: { path: string; label: string }) {
  const { t } = useI18n();
  const url = `${location.origin}${path}`;
  const copy = async () => {
    if (await copyText(url)) toast.success(t('desk.link_copied'));
    else toast.error(t('desk.link_copy_failed'));
  };
  // A refused share menu still leaves the link on the clipboard.
  const share = async () => {
    if ((await shareLink(url)) === 'refused') await copy();
  };
  return (
    <div className="grid gap-2">
      <Field label={label}>
        <Input readOnly value={url} onFocus={(e) => e.target.select()} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={copy}>
          <Copy aria-hidden /> {t('desk.link_copy')}
        </Button>
        {canShare() && (
          <Button variant="outline" onClick={share}>
            <Share2 aria-hidden /> {t('desk.link_share')}
          </Button>
        )}
      </div>
    </div>
  );
}

export function LinkDialog({ visit: v, open, onClose }: { visit: VisitDetail; open: boolean; onClose(): void }) {
  const { t } = useI18n();
  const b = useBranch();
  const [replace, setReplace] = useState(false);
  const [token, setToken] = useState('');
  const make = useAction<{ token: string }>({ success: null, onDone: (r) => setToken(r.token) });
  useEffect(() => {
    if (!open) return;
    setToken('');
    setReplace(false);
  }, [open]);
  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && onClose()}
      side="center"
      title={t('desk.link')}
      description={t('desk.link_hint')}
      footer={
        !token && (
          <Button busy={make.busy} onClick={() => make.run({ path: `/v1/branches/${b.id}/visits/${v.id}/link`, body: { replace } })}>
            {t('desk.link_make')}
          </Button>
        )
      }
    >
      {token ? (
        <LinkBox path={`/visit#${token}`} label={t('desk.link_for', { name: v.client?.name ?? v.code })} />
      ) : (
        <Checkbox label={t('desk.link_replace')} hint={t('desk.link_replace_hint')} checked={replace} onCheckedChange={(x) => setReplace(x === true)} />
      )}
    </Sheet>
  );
}

/** One-time codes read out at the desk after the client has shown who they are. */
export function CodeDialog({ client, open, onClose }: { client: NonNullable<VisitDetail['client']>; open: boolean; onClose(): void }) {
  const { t, time } = useI18n();
  const b = useBranch();
  const [checked, setChecked] = useState(false);
  const [made, setMade] = useState<{ code: string; expiresAt: number } | null>(null);
  const kind = client.account ? 'reset' : 'link';
  const make = useAction<{ code: string; expiresAt: number }>({ success: null, onDone: setMade });
  useEffect(() => {
    if (!open) return;
    setChecked(false);
    setMade(null);
  }, [open]);
  if (!open) return null;
  return (
    <FormSheet
      side="center"
      title={t(`desk.code_${kind}`)}
      description={t(`desk.code_${kind}_hint`)}
      action={made ? null : t('desk.code_make')}
      busy={make.busy}
      onClose={onClose}
      onSave={() => make.run({ path: `/v1/branches/${b.id}/clients/${client.id}/${kind}-code`, body: { verified: true } })}
    >
      {made ? (
        <div role="status" className="grid gap-2">
          <p className="tabular select-all font-serif text-4xl font-bold tracking-wider">{`${made.code.slice(0, 4)} ${made.code.slice(4)}`}</p>
          <p>{t(`desk.code_${kind}_use`, { path: `${location.host}${kind === 'reset' ? '/account/reset' : '/visits'}` })}</p>
          <p className="text-muted-foreground">{t('desk.code_until', { time: time(made.expiresAt, b.timeZone) })}</p>
        </div>
      ) : (
        <Checkbox
          label={t('desk.code_checked', { name: client.name })}
          hint={t('desk.code_checked_hint')}
          needed={!checked && t('booking.need_terms')}
          checked={checked}
          onCheckedChange={(x) => setChecked(x === true)}
        />
      )}
    </FormSheet>
  );
}
