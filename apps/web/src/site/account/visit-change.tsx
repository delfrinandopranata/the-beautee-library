import { useQuery } from '@tanstack/react-query';
import { toLocal } from '@tbl/domain';
import { useEffect, useRef, useState } from 'react';
import { CancelReason, said, type Why } from '@/components/cancel-why';
import { DayPicker } from '@/components/day-picker';
import { Button, Choices, Failed, Loading, Note, Sheet } from '@/components/ui';
import { TimeChoices } from '@/components/visits';
import { ApiFailure, get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import type { ClientVisit } from './visit-view.tsx';

/** Someone else has the time by now. Nothing was changed, so the visit is still where it was. */
const TAKEN = ['slot_unavailable', 'resource_conflict', 'resource_blocked'];

/** Choose another time. The current time stays reserved until the new one is confirmed. */
export function MoveVisit({
  visit: v,
  open,
  onClose,
  onChanged,
  onMoved,
}: {
  visit: ClientVisit;
  open: boolean;
  onClose(): void;
  onChanged(): void;
  onMoved(token: string): void;
}) {
  const { t, date: day, time, localDate } = useI18n();
  const z = v.branch.timeZone;
  const today = toLocal(Math.floor(Date.now() / 1000), z).date;
  const [date, setDate] = useState('');
  const [start, setStart] = useState<number | null>(null);
  const [who, setWho] = useState<'same' | 'anyone'>('same');
  const chosen = [...new Set(v.items.flatMap((i) => (i.chosen && i.staff ? [i.staff] : [])))];
  const anyone = who === 'anyone';
  const save = useAction<{ token: string }>({ success: null, quiet: true, onDone: (r) => onMoved(r.token) });
  // The message is about the last try. It goes once something else is chosen, so it never seems to be about the new time.
  const again = () => {
    if (save.error) save.reset();
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: begin at the visit's own day each time it opens
  useEffect(() => {
    if (!open) return;
    again();
    setDate(toLocal(v.starts, z).date);
    setStart(null);
    setWho('same');
  }, [open]);
  const times = useQuery({
    queryKey: ['client-visit', v.id, v.version, 'times', date, who],
    queryFn: () => get<{ slots: { start: number; end: number }[]; next: string[] }>(`/v1/visits/${v.id}/alternatives?date=${date}${anyone ? '&anyone=1' : ''}`),
    enabled: open && Boolean(date),
    staleTime: 10_000,
  });
  // The pressed button is off now and stands below the message, which may be scrolled out of view on a phone.
  const outcome = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!save.error) return;
    outcome.current?.focus({ preventScroll: true });
    outcome.current?.scrollIntoView({ block: 'nearest' });
  }, [save.error]);
  const taken = save.error instanceof ApiFailure && TAKEN.includes(save.error.code);
  const submit = () =>
    save.runAsync({ path: `/v1/bookings/${v.id}/move`, body: { start, version: v.version, anyone } }).catch((e) => {
      if (!(e instanceof ApiFailure)) return;
      if (['stale_version', 'change_window_closed', 'link_invalid'].includes(e.code)) onChanged();
      else void times.refetch();
    });
  const pickDay = (d: string) => {
    again();
    setDate(d);
    setStart(null);
  };
  const pickTime = (s: number) => {
    again();
    setStart(s);
  };
  const slots = times.data?.slots ?? [];
  const free = start !== null && slots.some((s) => s.start === start);
  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && onClose()}
      side="center"
      wide
      title={t('account.move')}
      description={t('account.move_now', { date: day(v.starts, z), time: time(v.starts, z) })}
      footer={
        <Button busy={save.busy} disabled={!free} onClick={submit}>
          {free && start !== null ? t('account.move_save', { date: day(start, z, 'short'), time: time(start, z) }) : t('account.move_choose')}
        </Button>
      }
    >
      <div className="grid gap-5">
        {save.error && (
          <div ref={outcome} tabIndex={-1} className="scroll-mt-4 outline-none">
            {taken ? (
              <Note tone="attention" live title={t('account.move_taken')}>
                {t('account.move_kept', { date: day(v.starts, z), time: time(v.starts, z) })}
              </Note>
            ) : (
              <Failed error={save.error} />
            )}
          </div>
        )}
        <DayPicker min={today} value={date} onValue={pickDay} />
        {chosen.length > 0 && (
          <Choices<'same' | 'anyone'>
            layout="chips"
            label={t('account.move_who')}
            value={who}
            onValue={(w) => {
              again();
              setWho(w);
              setStart(null);
            }}
            options={[
              { value: 'same', label: chosen.join(', ') },
              { value: 'anyone', label: t('account.anyone') },
            ]}
          />
        )}
        {times.isPending ? (
          <Loading rows={1} />
        ) : times.error ? (
          <Failed error={times.error} onRetry={() => times.refetch()} />
        ) : slots.length ? (
          <TimeChoices label={t('account.free_times')} starts={slots.map((s) => s.start)} zone={z} near={v.starts} value={start} onValue={pickTime} />
        ) : (
          <Note live title={t('account.day_full')}>
            {times.data?.next.length ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {times.data.next.map((d) => (
                  <Button key={d} variant="outline" onClick={() => pickDay(d)}>
                    {localDate(d)}
                  </Button>
                ))}
              </div>
            ) : (
              t(chosen.length > 0 && !anyone ? 'account.day_full_anyone' : 'account.day_full_hint')
            )}
          </Note>
        )}
        <p className="text-muted-foreground">{t('account.move_price')}</p>
      </div>
    </Sheet>
  );
}

/** What cancelling costs and gives back is shown first, with moving offered as the other way out. */
export function CancelDialog({ visit: v, open, onClose, onChanged, onMove }: { visit: ClientVisit; open: boolean; onClose(): void; onChanged(): void; onMove(): void }) {
  const { t, money, date, time } = useI18n();
  const z = v.branch.timeZone;
  const { fee, refundable, withheld } = v.cancellation;
  // A time that still waits for its deposit is given back. Nothing was agreed yet that could be cancelled.
  const waiting = v.state === 'held';
  const [why, setWhy] = useState<Why>('unsaid');
  const save = useAction({
    success: waiting ? 'account.released' : 'account.cancelled',
    quiet: true,
    onDone: () => {
      onClose();
      onChanged();
    },
  });
  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        if (o) return;
        save.reset();
        onClose();
      }}
      side="center"
      title={t(waiting ? 'account.release_title' : 'account.cancel_title')}
      description={`${date(v.starts, z)}, ${time(v.starts, z)}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t(waiting ? 'account.release_keep' : 'account.keep')}
          </Button>
          <Button
            variant="destructive"
            busy={save.busy}
            onClick={() => save.runAsync({ path: `/v1/bookings/${v.id}/cancel`, body: { version: v.version, acceptFee: fee, ...said(why) } }).catch(onChanged)}
          >
            {t(waiting ? 'account.release' : 'account.cancel_save')}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        {save.error && <Failed error={save.error} />}
        <ul className="grid gap-2" aria-live="polite">
          <li className="text-lg font-bold">{fee ? t('account.fee', { amount: money(fee) }) : t('account.fee_none')}</li>
          {refundable > 0 && <li>{t('account.refund', { amount: money(refundable) })}</li>}
          {withheld > 0 && <li>{t('account.withheld', { amount: money(withheld) })}</li>}
          {v.items.some((i) => i.pack?.reserved) && <li>{t(fee ? 'account.pack_lost' : 'account.pack_kept')}</li>}
        </ul>
        {waiting && <p>{t('account.release_hint')}</p>}
        {v.canChange && (
          <Note
            action={
              <Button variant="outline" onClick={onMove}>
                {t('account.move')}
              </Button>
            }
          >
            {t('account.move_instead')}
          </Note>
        )}
        {!waiting && <CancelReason label={t('account.why')} value={why} onValue={setWhy} />}
      </div>
    </Sheet>
  );
}
