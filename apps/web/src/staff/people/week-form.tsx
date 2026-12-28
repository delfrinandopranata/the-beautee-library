import { useState } from 'react';
import { FormSheet } from '@/components/form-sheet';
import { Field, Input, Switch } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { useToday } from '../stock/parts.tsx';
import { draft, EntriesEditor, type EntryDraft, usualShift } from './entries.tsx';
import { type Affected, type Rule, WEEK } from './parts.tsx';

/** The week someone normally works, from a chosen date onwards. */
export function WeekForm({ person, rules, onClose, onDone }: { person: { id: string; name: string }; rules: Rule[]; onClose(): void; onDone(v: Affected[]): void }) {
  const { t } = useI18n();
  const branch = useBranch();
  const today = useToday();
  const [from, setFrom] = useState(today);
  const [week, setWeek] = useState<Record<number, EntryDraft[]>>(() => {
    const now = rules.filter((r) => r.validFrom <= today && (r.validTo === null || r.validTo >= today));
    const base = now.length ? now : rules.filter((r) => r.validFrom === rules.map((x) => x.validFrom).sort()[0]);
    return Object.fromEntries(WEEK.map((d) => [d, base.filter((r) => r.weekday === d).map(draft)]));
  });
  const save = useAction<{ affected: Affected[] }>({ refresh: [['team', branch.id], ['roster'], ['reassign']], onDone: (r) => onDone(r.affected) });
  const first = WEEK.map((d) => week[d] ?? []).find((l) => l.length);
  return (
    <FormSheet
      wide
      title={t('people.week_of', { name: person.name })}
      description={t('people.week_form_hint')}
      action={t('people.save_week')}
      busy={save.busy}
      onClose={onClose}
      onSave={() =>
        save.run({
          method: 'PUT',
          path: `/v1/branches/${branch.id}/team/${person.id}/roster`,
          body: { from, rules: WEEK.flatMap((weekday) => (week[weekday] ?? []).map(({ kind, starts, ends }) => ({ weekday, kind, starts, ends }))) },
        })
      }
    >
      <Field label={t('people.applies_from')} className="max-w-60">
        <Input type="date" required min={today} value={from} onChange={(e) => setFrom(e.target.value)} />
      </Field>
      <div className="divide-y divide-border border-y border-border">
        {WEEK.map((d) => {
          const list = week[d] ?? [];
          const change = (v: EntryDraft[]) => setWeek((w) => ({ ...w, [d]: v }));
          return (
            <section key={d} className="py-2" aria-label={t(`people.day.${d}`)}>
              <Switch
                label={t(`people.day.${d}`)}
                hint={list.length ? undefined : t('people.day_off')}
                checked={list.length > 0}
                // A new day starts like the first working day, which is usually right.
                onCheckedChange={(on) => change(on ? (first ? first.map(draft) : [usualShift()]) : [])}
              />
              {list.length > 0 && (
                <div className="pb-4">
                  <EntriesEditor entries={list} onChange={change} />
                </div>
              )}
            </section>
          );
        })}
      </div>
    </FormSheet>
  );
}
