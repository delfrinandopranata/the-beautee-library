import { useQuery } from '@tanstack/react-query';
import { toInstant, toLocal } from '@tbl/domain';
import { useEffect, useMemo, useState } from 'react';
import { DayPicker } from '@/components/day-picker';
import { Button, Failed, Field, Input, Loading, Note, PartFailed, Select, Sheet } from '@/components/ui';
import { TimeChoices } from '@/components/visits';
import { ApiFailure, get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { isPlace, type Slot, type useCalendar, useDeskCatalog, useToday, type VisitDetail, visitLists } from './data.ts';
import { onSubmit } from './lookup.tsx';
import type { Wish } from './visit-drawer.tsx';

const TAKEN = ['slot_unavailable', 'resource_conflict', 'resource_blocked', 'date_past'];

/**
 * Move by keyboard, touch or after a drag: date, person, place, time and reason. When the time is
 * taken in the meantime every choice stays, and the nearest free times are offered.
 */
export function MoveDialog({
  visit: v,
  calendar,
  open,
  wish,
  onClose,
  onStale,
}: {
  visit: VisitDetail;
  calendar: ReturnType<typeof useCalendar>;
  open: boolean;
  wish: Wish | null;
  onClose(): void;
  /** Resolves once the current visit is on screen. */
  onStale(): Promise<unknown>;
}) {
  const { t, pick, date: day, time, localDate } = useI18n();
  const b = useBranch();
  const today = useToday();
  const catalog = useDeskCatalog();
  const [date, setDate] = useState('');
  const [staff, setStaff] = useState<string[]>([]);
  const [unit, setUnit] = useState('');
  const [start, setStart] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [reloading, setReloading] = useState(false);
  const [trouble, setTrouble] = useState<'taken' | 'stale' | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: choices are set when the dialog opens and stay put when the visit reloads
  useEffect(() => {
    if (!open) return;
    const from = wish?.start ?? v.starts;
    const now = Math.floor(Date.now() / 1000);
    setDate(toLocal(Math.max(from, now), b.timeZone).date);
    // A drop on another person changes the services of the lane it came from.
    setStaff(v.items.map((i) => (wish?.staffId && (wish.fromStaffId ? i.staffId === wish.fromStaffId : true) ? wish.staffId : (i.staffId ?? ''))));
    setUnit(wish?.unitId ?? '');
    setStart(Math.max(from, now) === from ? from : null);
    setReason('');
    setTrouble(null);
  }, [open]);
  const pickDate = (d: string) => {
    setDate(d);
    // Keep the hour that was chosen.
    if (d && start !== null) setStart(toInstant(d, toLocal(start, b.timeZone).minute, b.timeZone));
  };
  const same = start === v.starts && !unit && v.items.every((i, n) => (i.staffId ?? '') === staff[n]);
  const staffKey = staff.join(',');
  const times = useQuery({
    queryKey: ['calendar', b.id, 'alternatives', v.id, v.version, date, staffKey, unit],
    queryFn: () => get<{ slots: Slot[]; next: string[] }>(`/v1/branches/${b.id}/visits/${v.id}/alternatives?date=${date}&staffIds=${staffKey}${unit ? `&pins=${unit}` : ''}`),
    enabled: open && Boolean(date) && staff.length === v.items.length,
    staleTime: 10_000,
  });
  const save = useAction({
    refresh: visitLists(b.id),
    success: 'desk.move_done',
    quiet: true,
    onDone: onClose,
  });
  const slots = times.data?.slots ?? [];
  const free = start !== null && slots.some((s) => s.start === start);
  const near = useMemo(() => {
    if (start === null || free) return [];
    return [...slots]
      .sort((a, z) => Math.abs(a.start - start) - Math.abs(z.start - start))
      .slice(0, 4)
      .map((s) => s.start)
      .sort((a, z) => a - z);
  }, [slots, start, free]);
  const submit = async () => {
    if (start === null || !free) return;
    setTrouble(null);
    try {
      await save.runAsync({
        path: `/v1/branches/${b.id}/visits/${v.id}/move`,
        body: { start, version: v.version, staffIds: staff.map((s) => s || null), ...(unit ? { pins: [unit] } : {}), reason: reason.trim() },
      });
    } catch (e) {
      if (!(e instanceof ApiFailure)) return;
      if (TAKEN.includes(e.code)) {
        setTrouble('taken');
        await times.refetch();
      } else if (e.code === 'stale_version') {
        // Saving waits until the new version is here, or a quick second press would fail the same way.
        setReloading(true);
        await onStale();
        setReloading(false);
        setTrouble('stale');
      }
    }
  };
  const other = save.error && !trouble ? save.error : null;
  const lanes = calendar.data?.lanes ?? [];
  const places = lanes.filter(isPlace);
  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && onClose()}
      side="center"
      wide
      title={t('desk.move')}
      description={t('desk.move_now', { name: v.client?.name ?? v.code, date: day(v.starts, b.timeZone), time: time(v.starts, b.timeZone) })}
      footer={
        <Button type="submit" form="move-form" busy={save.busy || reloading} disabled={!free || same}>
          {start !== null && free && !same ? t('desk.move_save', { date: day(start, b.timeZone, 'short'), time: time(start, b.timeZone) }) : t('desk.move')}
        </Button>
      }
    >
      <form id="move-form" className="grid gap-5" onSubmit={onSubmit(submit)}>
        {trouble && (
          <Note tone="attention" live title={t(trouble === 'taken' ? 'desk.move_taken' : 'desk.move_stale')}>
            {t(trouble === 'taken' ? 'desk.move_taken_hint' : 'desk.move_stale_hint')}
          </Note>
        )}
        {other && <Failed error={other} />}
        <DayPicker required min={today} value={date} onValue={pickDate} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('desk.place')}>
            <Select value={unit} onChange={(e) => setUnit(e.target.value)}>
              <option value="">{t('desk.any_place')}</option>
              {places.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </Select>
          </Field>
          {v.items.map((i, n) => (
            <Field key={i.id} label={v.items.length > 1 ? t('desk.practitioner_for', { service: pick(i.title) }) : t('desk.practitioner')}>
              <Select value={staff[n] ?? ''} onChange={(e) => setStaff(staff.map((s, x) => (x === n ? e.target.value : s)))}>
                <option value="">{t('desk.anyone')}</option>
                {lanes
                  .filter((l) => l.kind === 'person' && (l.id === staff[n] || !catalog.data || catalog.data.people.some((p) => p.id === l.id && p.services.includes(i.serviceId))))
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
              </Select>
            </Field>
          ))}
        </div>
        <PartFailed query={calendar} part={t('desk.people_places')} />
        <div className="grid gap-3">
          <p className="font-bold">{t('desk.free_times')}</p>
          {times.isPending ? (
            <Loading rows={1} />
          ) : times.error ? (
            <Failed error={times.error} onRetry={() => times.refetch()} />
          ) : (
            <>
              {start !== null && !free && slots.length > 0 && (
                <Note tone="attention" live>
                  <p>{t('desk.not_free', { time: time(start, b.timeZone) })}</p>
                  <div className="mt-2">
                    <TimeChoices label={t('desk.nearest')} starts={near} zone={b.timeZone} value={null} onValue={setStart} />
                  </div>
                </Note>
              )}
              {slots.length ? (
                <TimeChoices label={t('desk.free_times')} starts={slots.map((s) => s.start)} zone={b.timeZone} near={v.starts} value={start} onValue={setStart} />
              ) : (
                <Note live title={t('desk.day_full')}>
                  {times.data?.next.length ? (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {times.data.next.map((d) => (
                        <Button key={d} variant="outline" onClick={() => pickDate(d)}>
                          {localDate(d)}
                        </Button>
                      ))}
                    </div>
                  ) : (
                    t('desk.day_full_hint')
                  )}
                </Note>
              )}
            </>
          )}
        </div>
        <Field label={t('common.reason')} hint={t('desk.move_reason_hint')}>
          <Input required maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </form>
    </Sheet>
  );
}
