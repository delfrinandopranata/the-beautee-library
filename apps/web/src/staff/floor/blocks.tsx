import { toInstant } from '@tbl/domain';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button, Confirm, Field, Input, Note, Select, Sheet } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { type Block, type Lane, visitLists } from './data.ts';
import { onSubmit } from './lookup.tsx';

const minutes = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));

/** Take a person or a place out of the calendar. Visits already there are flagged, never dropped. */
export function BlockDialog({ open, onOpenChange, lanes, date }: { open: boolean; onOpenChange(v: boolean): void; lanes: Lane[]; date: string }) {
  const { t } = useI18n();
  const b = useBranch();
  const { can } = useSession();
  const [f, setF] = useState({ resourceId: '', date, from: '12:00', until: '13:00', reason: '', repair: false });
  const save = useAction<{ affected: string[] }>({
    refresh: visitLists(b.id),
    success: null,
    onDone: (r) => {
      onOpenChange(false);
      if (r.affected.length) toast.warning(t('desk.block_affected', { count: r.affected.length }));
      else toast.success(t('desk.block_done'));
    },
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: start fresh each time the dialog opens
  useEffect(() => {
    if (open) setF((x) => ({ ...x, date, resourceId: '', reason: '' }));
  }, [open]);
  const lane = lanes.find((l) => l.id === f.resourceId);
  // Someone who may only manage equipment blocks places, and someone who may only override visits blocks time.
  const kind = lane && lane.kind !== 'person' && can('equipment.manage') && (f.repair || !can('visits.override')) ? 'maintenance' : 'manual';
  const order = f.from < f.until;
  const set = (change: Partial<typeof f>) => setF({ ...f, ...change });
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      side="center"
      title={t('desk.block')}
      description={t('desk.block_hint')}
      footer={
        <Button type="submit" form="block-form" busy={save.busy} disabled={!order}>
          {t('desk.block_save')}
        </Button>
      }
    >
      <form
        id="block-form"
        className="grid gap-4"
        onSubmit={onSubmit(() =>
          save.run({
            path: `/v1/branches/${b.id}/blocks`,
            body: {
              resourceId: f.resourceId,
              kind,
              starts: toInstant(f.date, minutes(f.from), b.timeZone),
              ends: toInstant(f.date, minutes(f.until), b.timeZone),
              reason: f.reason.trim(),
            },
          }),
        )}
      >
        {!lanes.length && <Note tone="attention">{t('desk.block_nothing')}</Note>}
        <Field label={t('desk.block_what')}>
          <Select required value={f.resourceId} onChange={(e) => set({ resourceId: e.target.value })}>
            <option value="">{t('desk.choose')}</option>
            {[...new Set(lanes.map((l) => l.kind))].map((k) => (
              <optgroup key={k} label={t(`desk.kind.${k}` as 'desk.kind.person')}>
                {lanes
                  .filter((l) => l.kind === k)
                  .map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
              </optgroup>
            ))}
          </Select>
        </Field>
        <Field label={t('common.date')}>
          <Input type="date" required value={f.date} onChange={(e) => set({ date: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label={t('desk.from')}>
            <Input type="time" required value={f.from} onChange={(e) => set({ from: e.target.value })} />
          </Field>
          <Field label={t('desk.until')} error={order ? undefined : t('error.hours_order')}>
            <Input type="time" required value={f.until} onChange={(e) => set({ until: e.target.value })} />
          </Field>
        </div>
        {lane && lane.kind !== 'person' && can('equipment.manage') && can('visits.override') && (
          <Field label={t('desk.block_kind')}>
            <Select value={f.repair ? 'maintenance' : 'manual'} onChange={(e) => set({ repair: e.target.value === 'maintenance' })}>
              <option value="manual">{t('desk.block.manual')}</option>
              <option value="maintenance">{t('desk.block.maintenance')}</option>
            </Select>
          </Field>
        )}
        <Field label={t('common.reason')} hint={t('desk.block_reason_hint')}>
          <Input required maxLength={200} value={f.reason} onChange={(e) => set({ reason: e.target.value })} />
        </Field>
      </form>
    </Sheet>
  );
}

export function ReleaseDialog({ block, lanes, onClose }: { block: Block | null; lanes: Lane[]; onClose(): void }) {
  const { t, time, date } = useI18n();
  const b = useBranch();
  const { can } = useSession();
  const release = useAction({ refresh: visitLists(b.id), success: 'desk.release_done', onDone: onClose });
  const lane = lanes.find((l) => l.id === block?.resourceId);
  const span = block ? `${date(block.starts, b.timeZone)}, ${time(block.starts, b.timeZone)}–${time(block.ends, b.timeZone)}` : '';
  const may = block?.kind !== 'leave' && can('equipment.manage');
  if (!may)
    return (
      <Sheet open={Boolean(block)} onOpenChange={(v) => !v && onClose()} side="center" title={lane?.name ?? ''}>
        <p className="tabular font-bold">{span}</p>
        {block?.reason && <p>{block.reason}</p>}
        <Note className="mt-4">{t(block?.kind === 'leave' ? 'desk.release_leave' : 'desk.release_ask')}</Note>
      </Sheet>
    );
  return (
    <Confirm
      open={Boolean(block)}
      onOpenChange={(v) => !v && onClose()}
      title={t('desk.release_title', { name: lane?.name ?? '' })}
      body={
        <>
          <p className="tabular">{span}</p>
          <p>{block?.reason}</p>
        </>
      }
      action={t('desk.release')}
      destructive={false}
      busy={release.busy}
      onConfirm={() => block && release.run({ path: `/v1/branches/${b.id}/blocks/${block.id}/release` })}
    />
  );
}
