import { CircleAlert } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useMistakes } from '@/components/mistakes';
import { Button, Checkbox, Choices, Field, Textarea } from '@/components/ui';
import { type Bilingual, useI18n } from '@/lib/i18n';

export interface FormQuestion {
  id: string;
  type: 'yes_no' | 'choice' | 'multi' | 'text';
  label: Bilingual;
  hint: Bilingual;
  options: { id: string; label: Bilingual }[];
  required: boolean;
  showIf: { question: string; value: string } | null;
}
export type Answers = Record<string, string | string[]>;

const has = (a: string | string[] | undefined, value: string) => (Array.isArray(a) ? a.includes(value) : a === value);
const blank = (a: string | string[] | undefined) => a === undefined || (typeof a === 'string' ? !a.trim() : a.length === 0);

/** Questions in order. One that depends on an earlier answer only appears when it applies. */
export function visibleQuestions(list: readonly FormQuestion[], answers: Answers): FormQuestion[] {
  const shown: FormQuestion[] = [];
  for (const q of list) if (!q.showIf || (shown.some((s) => s.id === q.showIf?.question) && has(answers[q.showIf.question], q.showIf.value))) shown.push(q);
  return shown;
}

export function QuestionForm({
  questions,
  action,
  busy,
  onSend,
  preview,
}: {
  questions: readonly FormQuestion[];
  action: string;
  busy?: boolean;
  onSend(answers: Answers): void;
  /** In the editor the form can be tried out but not sent. */
  preview?: boolean;
}) {
  const { t, pick } = useI18n();
  const [answers, setAnswers] = useState<Answers>({});
  const [tried, setTried] = useState(false);
  const shown = visibleQuestions(questions, answers);
  const set = (id: string, value: string | string[]) => setAnswers((a) => ({ ...a, [id]: value }));
  const mistakes = useMistakes(shown.map((q) => ({ place: `q-${q.id}`, label: pick(q.label), wrong: q.required && blank(answers[q.id]) })));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (mistakes.stop()) return;
    onSend(Object.fromEntries(shown.filter((q) => !blank(answers[q.id])).map((q) => [q.id, answers[q.id] ?? ''])));
  };
  return (
    <form onSubmit={submit} noValidate data-written={!preview && Object.values(answers).some((a) => !blank(a)) ? '' : undefined} className="grid gap-6">
      {mistakes.list}
      {shown.map((q) => {
        const label = pick(q.label);
        const error = tried && q.required && blank(answers[q.id]) ? t('care.form.answer_needed') : undefined;
        const value = answers[q.id];
        if (q.type === 'text')
          return (
            <div key={q.id} id={`q-${q.id}`}>
              <Field label={label} hint={pick(q.hint) || undefined} optional={!q.required} error={error}>
                <Textarea maxLength={2000} value={typeof value === 'string' ? value : ''} onChange={(e) => set(q.id, e.target.value)} />
              </Field>
            </div>
          );
        const options =
          q.type === 'yes_no'
            ? [
                { value: 'yes', label: t('common.yes') },
                { value: 'no', label: t('common.no') },
              ]
            : q.options.map((o) => ({ value: o.id, label: pick(o.label) }));
        return (
          <fieldset key={q.id} id={`q-${q.id}`} aria-describedby={error ? `q-${q.id}-error` : undefined} className="grid gap-2">
            <legend className="mb-1.5 font-bold">
              {label} {!q.required && <span className="font-normal text-muted-foreground">({t('common.optional')})</span>}
            </legend>
            {pick(q.hint) && <p className="-mt-1 text-sm text-muted-foreground">{pick(q.hint)}</p>}
            {q.type === 'multi' ? (
              options.map((o) => (
                <Checkbox
                  key={o.value}
                  label={o.label}
                  checked={has(value, o.value)}
                  onCheckedChange={(on) => {
                    const now = Array.isArray(value) ? value : [];
                    set(q.id, on === true ? [...now, o.value] : now.filter((x) => x !== o.value));
                  }}
                />
              ))
            ) : (
              <Choices
                label={label}
                layout={q.type === 'yes_no' ? 'chips' : 'rows'}
                options={options}
                value={typeof value === 'string' ? value : null}
                onValue={(v) => set(q.id, v)}
              />
            )}
            {error && (
              <p id={`q-${q.id}-error`} className="flex items-start gap-1.5 text-sm font-bold text-destructive">
                <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {error}
              </p>
            )}
          </fieldset>
        );
      })}
      {!preview && (
        <Button type="submit" size="lg" busy={busy ?? false} className="justify-self-start">
          {action}
        </Button>
      )}
    </form>
  );
}
