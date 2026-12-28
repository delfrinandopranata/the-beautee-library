import { Trash2 } from 'lucide-react';
import { useContext, useId } from 'react';
import { Missing } from '@/components/mistakes';
import { Button, Field, Note, Refused, Select } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { type Entry, type EntryKind, TimeInput } from './parts.tsx';

export interface EntryDraft extends Entry {
  key: string;
}
export const draft = (e: Entry): EntryDraft => ({ key: crypto.randomUUID(), kind: e.kind, starts: e.starts, ends: e.ends });
export const usualShift = () => draft({ kind: 'work', starts: 540, ends: 1080 });

/** The first thing wrong with one day, in the words the server would use. */
export function entryProblem(list: readonly Entry[]): 'hours_order' | 'break_outside_shift' | 'hours_overlap' | null {
  if (list.some((e) => e.starts >= e.ends)) return 'hours_order';
  const work = list.filter((e) => e.kind === 'work');
  if (work.some((a) => work.some((b) => a !== b && a.starts < b.ends && b.starts < a.ends))) return 'hours_overlap';
  if (list.some((e) => (e.kind === 'break' || e.kind === 'training') && !work.some((w) => w.starts <= e.starts && e.ends <= w.ends))) return 'break_outside_shift';
  return null;
}

/** Shifts, breaks and training of one day. */
export function EntriesEditor({ entries, onChange }: { entries: EntryDraft[]; onChange(v: EntryDraft[]): void }) {
  const { t } = useI18n();
  const set = (key: string, patch: Partial<Entry>) => onChange(entries.map((e) => (e.key === key ? { ...e, ...patch } : e)));
  const problem = entryProblem(entries);
  const said = useContext(Refused) && !entries.length;
  const id = useId();
  const add = (kind: EntryKind) => {
    const last = entries.filter((e) => e.kind === 'work').at(-1);
    if (kind === 'work') onChange([...entries, draft({ kind, starts: Math.min(last ? last.ends + 60 : 540, 1380), ends: Math.min(last ? last.ends + 240 : 1080, 1440) })]);
    else {
      const middle = last ? Math.round((last.starts + last.ends) / 2 / 30) * 30 : 720;
      onChange([...entries, draft({ kind, starts: middle, ends: middle + 60 })]);
    }
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset needs a legend, and the day stands above this already
    <div
      role="group"
      aria-label={t('people.hours_of_day')}
      aria-describedby={said ? id : undefined}
      className="grid gap-3"
      data-needed={problem || !entries.length ? '' : undefined}
    >
      {said && <Missing id={id}>{t('people.shift_needed')}</Missing>}
      {entries.map((e) => (
        <div key={e.key} className="grid grid-cols-[1fr_1fr_auto] items-end gap-3 sm:grid-cols-[1.2fr_1fr_1fr_auto]">
          <Field label={t('people.entry')} className="col-span-3 sm:col-span-1">
            <Select value={e.kind} onChange={(x) => set(e.key, { kind: x.target.value as EntryKind })}>
              {(['work', 'break', 'training'] as const).map((k) => (
                <option key={k} value={k}>
                  {t(`people.entry.${k}`)}
                </option>
              ))}
            </Select>
          </Field>
          <TimeInput label={t('people.starts')} value={e.starts} onValue={(starts) => set(e.key, { starts })} />
          <TimeInput end label={t('people.ends')} value={e.ends} onValue={(ends) => set(e.key, { ends })} />
          <Button
            variant="ghost"
            size="icon"
            aria-label={t('people.remove_entry', { kind: t(`people.entry.${e.kind === 'off' ? 'break' : e.kind}`) })}
            onClick={() => onChange(entries.filter((x) => x.key !== e.key))}
          >
            <Trash2 aria-hidden />
          </Button>
        </div>
      ))}
      {problem && (
        <Note tone="destructive" live>
          {t(`error.${problem}`)}
        </Note>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => add('work')}>
          {entries.some((e) => e.kind === 'work') ? t('people.add_second_shift') : t('people.add_shift')}
        </Button>
        {entries.some((e) => e.kind === 'work') && (
          <>
            <Button variant="outline" onClick={() => add('break')}>
              {t('people.add_break')}
            </Button>
            <Button variant="outline" onClick={() => add('training')}>
              {t('people.add_training')}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
