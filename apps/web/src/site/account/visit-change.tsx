import { useQuery } from '@tanstack/react-query';
import { toLocal } from '@tbl/domain';
import { useEffect, useState } from 'react';
import { Button, Failed, Field, Input, Loading, Note, Sheet } from '@/components/ui';
import { TimeChoices } from '@/components/visits';
import { ApiFailure, get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import type { ClientVisit } from './visit-view.tsx';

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
  // biome-ignore lint/correctness/useExhaustiveDependencies: begin at the visit's own day each time it opens
  useEffect(() => {
    if (!open) return;
    setDate(toLocal(v.starts, z).date);
    setStart(null);
  }, [open]);
  const times = useQuery({
    queryKey: ['client-visit', v.id, v.version, 'times', date],
    queryFn: () => get<{ slots: { start: number; end: number }[]; next: string[] }>(`/v1/visits/${v.id}/alternatives?date=${date}`),
    enabled: open && Boolean(date),
    staleTime: 10_000,
  });
  const save = useAction<{ token: string }>({ success: null, quiet: true, onDone: (r) => onMoved(r.token) });
  const submit = () =>
    save.runAsync({ path: `/v1/bookings/${v.id}/move`, body: { start, version: v.version } }).catch((e) => {
      if (!(e instanceof ApiFailure)) return;
      if (['stale_version', 'change_window_closed', 'link_invalid'].includes(e.code)) onChanged();
      else void times.refetch();
    });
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
        {save.error && <Failed error={save.error} />}
        <Field label={t('common.date')} className="max-w-56">
          <Input
            type="date"
            min={today}
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setStart(null);
            }}
          />
        </Field>
        {times.isPending ? (
          <Loading rows={1} />
        ) : times.error ? (
          <Failed error={times.error} onRetry={() => times.refetch()} />
        ) : slots.length ? (
          <TimeChoices label={t('account.free_times')} starts={slots.map((s) => s.start)} zone={z} value={start} onValue={setStart} />
        ) : (
          <Note live title={t('account.day_full')}>
            {times.data?.next.length ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {times.data.next.map((d) => (
                  <Button key={d} variant="outline" onClick={() => setDate(d)}>
                    {localDate(d)}
                  </Button>
                ))}
              </div>
            ) : (
              t('account.day_full_hint')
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
  const save = useAction({
    success: 'account.cancelled',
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
      title={t('account.cancel_title')}
      description={`${date(v.starts, z)}, ${time(v.starts, z)}`}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('account.keep')}
          </Button>
          <Button
            variant="destructive"
            busy={save.busy}
            onClick={() => save.runAsync({ path: `/v1/bookings/${v.id}/cancel`, body: { version: v.version, acceptFee: fee } }).catch(onChanged)}
          >
            {t('account.cancel_save')}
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
        </ul>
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
      </div>
    </Sheet>
  );
}
