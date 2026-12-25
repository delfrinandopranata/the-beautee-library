import { toInstant, toLocal } from '@tbl/domain';
import { useState } from 'react';
import { Badge, Button, Field, Input, Select, Sheet, Textarea } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { useToday } from '../stock/parts.tsx';
import { TimeInput } from './parts.tsx';

export type ClockKind = 'in' | 'out' | 'break_start' | 'break_end';
export const CLOCK_KINDS: readonly ClockKind[] = ['in', 'break_start', 'break_end', 'out'];
export interface ClockEntry {
  id: string;
  kind: ClockKind;
  at: number;
  corrects: string | null;
  removed: boolean;
  reason: string;
  byOther?: boolean;
}
export type LeaveKind = 'annual' | 'sick' | 'unpaid' | 'other';
export type LeaveState = 'requested' | 'approved' | 'declined' | 'cancelled';

export function DecisionBadge({ state }: { state: LeaveState }) {
  const { t } = useI18n();
  return <Badge tone={state === 'approved' ? 'success' : state === 'requested' ? 'attention' : 'neutral'}>{t(`people.decision.${state}`)}</Badge>;
}

/** What a corrected entry said first, and what it says now. */
export function EntryText({ entry, all }: { entry: ClockEntry; all: readonly ClockEntry[] }) {
  const { t, time } = useI18n();
  const branch = useBranch();
  const newer = all.find((e) => e.corrects === entry.id);
  return (
    <span className="tabular block">
      <span className={newer ? 'text-muted-foreground line-through' : 'font-bold'}>
        {time(entry.at, branch.timeZone)} {t(`people.clock.${entry.kind}`)}
      </span>
      {newer && (
        <span className="ml-2">
          <span className="sr-only">{t('people.now_reads')} </span>
          {newer.removed ? (
            t('people.entry_removed')
          ) : (
            <strong>
              {time(newer.at, branch.timeZone)} {t(`people.clock.${newer.kind}`)}
            </strong>
          )}
          <span className="block text-sm text-muted-foreground">{newer.reason}</span>
        </span>
      )}
      {!entry.corrects && !newer && entry.reason && <span className="block text-sm font-normal text-muted-foreground">{entry.reason}</span>}
    </span>
  );
}

/** Add, change or remove a clock entry. Your own changes wait for someone else. */
export function CorrectionForm({ entry, person, date, onClose }: { entry?: ClockEntry; person?: { id: string; name: string }; date?: string; onClose(): void }) {
  const { t } = useI18n();
  const branch = useBranch();
  const today = useToday();
  const was = entry ? toLocal(entry.at, branch.timeZone) : null;
  const [action, setAction] = useState<'add' | 'change' | 'remove'>(entry ? 'change' : 'add');
  const [kind, setKind] = useState<ClockKind>(entry?.kind ?? 'out');
  const [day, setDay] = useState(was?.date ?? date ?? today);
  const [minute, setMinute] = useState(was?.minute ?? 1080);
  const [reason, setReason] = useState('');
  const save = useAction({ refresh: [['my-time'], ['attendance']], success: person ? 'common.saved' : 'people.correction_sent', onDone: onClose });
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={entry ? t('people.correct_entry') : t('people.add_entry')}
      description={person ? t('people.correct_for', { name: person.name }) : t('people.correct_hint')}
      footer={
        <Button
          busy={save.busy}
          disabled={!reason.trim() || !day}
          onClick={() =>
            save.run({
              path: `/v1/branches/${branch.id}/clock/requests`,
              body: {
                action,
                eventId: entry?.id ?? null,
                kind,
                at: action === 'remove' && entry ? entry.at : toInstant(day, minute % 1440, branch.timeZone),
                reason,
                staffId: person?.id ?? null,
              },
            })
          }
        >
          {person ? t('people.save_correction') : t('people.ask_correction')}
        </Button>
      }
    >
      <div className="grid gap-5">
        {entry && (
          <Field label={t('people.what_wrong')}>
            <Select value={action} onChange={(e) => setAction(e.target.value as typeof action)}>
              <option value="change">{t('people.wrong_time')}</option>
              <option value="remove">{t('people.not_happened')}</option>
            </Select>
          </Field>
        )}
        {action !== 'remove' && (
          <>
            <Field label={t('people.entry')}>
              <Select value={kind} onChange={(e) => setKind(e.target.value as ClockKind)}>
                {CLOCK_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`people.clock.${k}`)}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field label={t('common.date')}>
                <Input type="date" max={today} value={day} onChange={(e) => setDay(e.target.value)} />
              </Field>
              <TimeInput label={t('common.time')} value={minute} onValue={setMinute} />
            </div>
          </>
        )}
        <Field label={t('common.reason')}>
          <Textarea maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}
