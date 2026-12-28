import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { FormSheet } from '@/components/form-sheet';
import { Button, Checkbox, Choices, Field, Input, Select, Switch } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import type { FormQuestion } from '@/site/care/questions';

export interface Question {
  id: string;
  type: FormQuestion['type'];
  label_id: string;
  label_en: string;
  hint_id: string;
  hint_en: string;
  options: { id: string; label_id: string; label_en: string }[];
  required: boolean;
  restricted: boolean;
  flag: string[];
  show_if: { question: string; value: string } | null;
}
export interface Draft {
  titleId: string;
  titleEn: string;
  audience: 'client' | 'team';
  reReview: boolean;
  questions: Question[];
}

/** Ids stay with a question through every version, so conditions and answers keep pointing at the right one. */
export const freshId = (prefix: string) => `${prefix}_${[...crypto.getRandomValues(new Uint8Array(6))].map((b) => (b % 36).toString(36)).join('')}`;
export const earlierUses = (list: readonly Question[], id: string) => list.some((q) => q.show_if?.question === id);
export const withoutQuestion = (list: readonly Question[], id: string) => list.filter((q) => q.id !== id);
/** A question must stay behind the one its condition looks at. */
export function moveIsSafe(list: readonly Question[], i: number, by: 1 | -1): boolean {
  const [upper, lower] = by === 1 ? [list[i], list[i + 1]] : [list[i - 1], list[i]];
  return Boolean(upper && lower) && lower?.show_if?.question !== upper?.id;
}
export const asClientSees = (list: readonly Question[]): FormQuestion[] =>
  list.map((q) => ({
    id: q.id,
    type: q.type,
    label: { id: q.label_id, en: q.label_en },
    hint: { id: q.hint_id, en: q.hint_en },
    options: q.options.map((o) => ({ id: o.id, label: { id: o.label_id, en: o.label_en } })),
    required: q.required,
    showIf: q.show_if,
  }));

const TYPES = ['yes_no', 'choice', 'multi', 'text'] as const;

export function QuestionSheet({ list, question, onSave, onClose }: { list: readonly Question[]; question: Question | null; onSave(q: Question): void; onClose(): void }) {
  const { t, pick } = useI18n();
  const [q, setQ] = useState<Question>(
    () =>
      question ?? {
        id: freshId('q'),
        type: 'yes_no',
        label_id: '',
        label_en: '',
        hint_id: '',
        hint_en: '',
        options: [],
        required: true,
        restricted: true,
        flag: [],
        show_if: null,
      },
  );
  const set = (part: Partial<Question>) => setQ((x) => ({ ...x, ...part }));
  const picks = q.type === 'choice' || q.type === 'multi';
  const at = question ? list.findIndex((x) => x.id === question.id) : list.length;
  const before = list.slice(0, at).filter((x) => x.type !== 'text');
  const depends = list.some((x) => x.show_if?.question === q.id);
  const on = before.find((x) => x.id === q.show_if?.question);
  const values = (x: Question) =>
    x.type === 'yes_no'
      ? [
          { id: 'yes', label: t('common.yes') },
          { id: 'no', label: t('common.no') },
        ]
      : x.options.map((o) => ({ id: o.id, label: pick({ id: o.label_id, en: o.label_en }) }));
  const empty = (text: string) => !text.trim() && t('common.wrong.missing');
  const option = (id: string, part: object) => set({ options: q.options.map((o) => (o.id === id ? { ...o, ...part } : o)) });
  const save = () => {
    const allowed = q.type === 'yes_no' ? ['yes', 'no'] : q.type === 'text' ? ['any'] : q.options.map((o) => o.id);
    onSave({ ...q, options: picks ? q.options : [], flag: q.flag.filter((f) => allowed.includes(f)) });
  };
  return (
    <FormSheet wide title={t(question ? 'care.question.edit' : 'care.question.add')} action={t('care.question.done')} busy={false} onClose={onClose} onSave={save}>
      <div className="grid gap-6">
        <Choices
          layout="chips"
          label={t('care.question.type')}
          value={q.type}
          onValue={(type) => set({ type, flag: [], options: q.options.length || (type !== 'choice' && type !== 'multi') ? q.options : [blank(), blank()] })}
          options={TYPES.map((v) => ({ value: v, label: t(`care.question.type.${v}`), disabled: depends && v !== q.type }))}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('care.question.label_id')} needed={empty(q.label_id)}>
            <Input maxLength={300} value={q.label_id} onChange={(e) => set({ label_id: e.target.value })} />
          </Field>
          <Field label={t('care.question.label_en')} needed={empty(q.label_en)}>
            <Input maxLength={300} value={q.label_en} onChange={(e) => set({ label_en: e.target.value })} />
          </Field>
          <Field label={t('care.question.hint_id')} optional>
            <Input maxLength={300} value={q.hint_id} onChange={(e) => set({ hint_id: e.target.value })} />
          </Field>
          <Field label={t('care.question.hint_en')} optional>
            <Input maxLength={300} value={q.hint_en} onChange={(e) => set({ hint_en: e.target.value })} />
          </Field>
        </div>
        {picks && (
          <fieldset className="grid gap-3">
            <legend className="mb-2 font-bold">{t('care.question.options')}</legend>
            {q.options.map((o, i) => (
              <div key={o.id} className="grid grid-cols-[1fr_auto] items-start gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <Field label={t('care.question.option_id', { n: i + 1 })} needed={empty(o.label_id)}>
                  <Input maxLength={120} value={o.label_id} onChange={(e) => option(o.id, { label_id: e.target.value })} />
                </Field>
                <Field label={t('care.question.option_en', { n: i + 1 })} className="max-sm:col-start-1" needed={empty(o.label_en)}>
                  <Input maxLength={120} value={o.label_en} onChange={(e) => option(o.id, { label_en: e.target.value })} />
                </Field>
                <Button
                  variant="ghost"
                  size="icon"
                  className="mt-7.5"
                  aria-label={t('care.question.option_remove', { n: i + 1 })}
                  disabled={q.options.length <= 2 || list.some((x) => x.show_if?.question === q.id && x.show_if.value === o.id)}
                  onClick={() => set({ options: q.options.filter((x) => x.id !== o.id) })}
                >
                  <Trash2 aria-hidden />
                </Button>
              </div>
            ))}
            {q.options.length < 20 && (
              <Button variant="outline" className="justify-self-start" onClick={() => set({ options: [...q.options, blank()] })}>
                <Plus aria-hidden /> {t('care.question.option_add')}
              </Button>
            )}
          </fieldset>
        )}
        <div className="border-t border-border pt-2">
          <Switch label={t('care.question.required')} checked={q.required} onCheckedChange={(required) => set({ required })} />
          <Switch label={t('care.question.restricted')} hint={t('care.question.restricted_hint')} checked={q.restricted} onCheckedChange={(restricted) => set({ restricted })} />
        </div>
        <fieldset>
          <legend className="font-bold">{t('care.question.flag')}</legend>
          <p className="text-sm text-muted-foreground">{t('care.question.flag_hint')}</p>
          {(q.type === 'text' ? [{ id: 'any', label: t('care.question.flag_any') }] : values(q)).map((v, i) => (
            <Checkbox
              key={v.id}
              label={v.label || t('care.question.option_id', { n: i + 1 })}
              checked={q.flag.includes(v.id)}
              onCheckedChange={(yes) => set({ flag: yes === true ? [...q.flag, v.id] : q.flag.filter((f) => f !== v.id) })}
            />
          ))}
        </fieldset>
        {before.length > 0 && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('care.question.when')}>
              <Select
                value={q.show_if?.question ?? ''}
                onChange={(e) => {
                  const next = before.find((x) => x.id === e.target.value);
                  set({ show_if: next ? { question: next.id, value: values(next)[0]?.id ?? '' } : null });
                }}
              >
                <option value="">{t('care.question.always')}</option>
                {before.map((x) => (
                  <option key={x.id} value={x.id}>
                    {pick({ id: x.label_id, en: x.label_en })}
                  </option>
                ))}
              </Select>
            </Field>
            {on && q.show_if && (
              <Field label={t('care.question.equals')}>
                <Select value={q.show_if.value} onChange={(e) => set({ show_if: { question: on.id, value: e.target.value } })}>
                  {values(on).map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
          </div>
        )}
      </div>
    </FormSheet>
  );
}

const blank = () => ({ id: freshId('o'), label_id: '', label_en: '' });
