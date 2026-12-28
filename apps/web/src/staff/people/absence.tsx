import { type FormEvent, useState } from 'react';
import { Button, Field, Input, Select, Sheet } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { useToday } from '../stock/parts.tsx';
import type { Affected } from './parts.tsx';
import type { LeaveKind } from './time-parts.tsx';

const KINDS: readonly LeaveKind[] = ['annual', 'sick', 'unpaid', 'other'];

export interface Span {
  kind: LeaveKind;
  from: string;
  to: string;
}

export const wrongSpan = ({ from, to }: Span) => Boolean(from && to && to < from);

/** What kind of leave, and which days. One day needs no last day. */
export function LeaveFields({ value, onValue }: { value: Span; onValue(v: Span): void }) {
  const { t } = useI18n();
  const today = useToday();
  const { kind, from, to } = value;
  return (
    <>
      <Field label={t('people.leave_kind')} hint={kind === 'sick' ? t('people.sick_hint') : undefined}>
        <Select value={kind} onChange={(e) => onValue({ ...value, kind: e.target.value as LeaveKind })}>
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`people.leave.${k}`)}
            </option>
          ))}
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label={t('people.first_day')}>
          <Input type="date" required min={kind === 'sick' ? undefined : today} value={from} onChange={(e) => onValue({ ...value, from: e.target.value })} />
        </Field>
        <Field label={t('people.last_day_off')} optional error={wrongSpan(value) ? t('error.date_order') : undefined}>
          <Input type="date" min={from || today} value={to} onChange={(e) => onValue({ ...value, to: e.target.value })} />
        </Field>
      </div>
    </>
  );
}

/** For someone who calls in sick, or tells the manager in person. Counts at once, without a request. */
export function RecordAbsence({ people, onClose, onDone }: { people: readonly { id: string; name: string }[]; onClose(): void; onDone(v: Affected[]): void }) {
  const { t } = useI18n();
  const branch = useBranch();
  const today = useToday();
  const [staffId, setStaffId] = useState(people.length === 1 ? (people[0]?.id ?? '') : '');
  const [span, setSpan] = useState<Span>({ kind: 'sick', from: today, to: '' });
  const save = useAction<{ affected: Affected[] }>({
    refresh: [['attendance'], ['roster'], ['reassign']],
    success: 'people.absence_saved',
    onDone: (r) => onDone(r.affected),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!wrongSpan(span)) save.run({ path: `/v1/branches/${branch.id}/absences`, body: { staffId, ...span, to: span.to || span.from } });
  };
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('people.record_absence')}
      description={t('people.record_absence_hint')}
      footer={
        <Button type="submit" form="absence" busy={save.busy}>
          {t('people.record_absence')}
        </Button>
      }
    >
      <form id="absence" onSubmit={submit} className="grid gap-5">
        <Field label={t('people.who_is_away')}>
          <Select required value={staffId} onChange={(e) => setStaffId(e.target.value)}>
            {people.length !== 1 && <option value="">{t('people.choose_name')}</option>}
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
        <LeaveFields value={span} onValue={setSpan} />
      </form>
    </Sheet>
  );
}
