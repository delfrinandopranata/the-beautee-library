import * as z from 'zod';
import { invalid } from '../../core/errors.ts';
import { lazy, obj, required, text } from '../../core/router.ts';

const key = lazy(() => z.string().regex(/^[a-z][a-z0-9_]{0,39}$/));
export const formKey = lazy(() => z.string().regex(/^[a-z][a-z0-9-]{1,39}$/));

const question = lazy(() =>
  obj({
    id: key(),
    type: z.enum(['yes_no', 'choice', 'multi', 'text']),
    label_id: required(300),
    label_en: required(300),
    hint_id: text(300).default(''),
    hint_en: text(300).default(''),
    options: z
      .array(obj({ id: key(), label_id: required(120), label_en: required(120) }))
      .max(20)
      .default([]),
    required: z.boolean(),
    /** Only the assigned practitioner reads the answer. An open answer also helps the desk prepare. */
    restricted: z.boolean().default(true),
    /** Answers a practitioner has to look at: option ids, yes, no, or "any" for free text. */
    flag: z.array(key()).max(20).default([]),
    show_if: obj({ question: key(), value: key() }).nullable().default(null),
  }),
);
export type Question = z.output<ReturnType<typeof question>>;

const values = (q: Question): string[] => (q.type === 'yes_no' ? ['yes', 'no'] : q.type === 'text' ? ['any'] : q.options.map((o) => o.id));

/** A form must make sense before anyone can publish it: unique ids, real options, conditions that look back. */
export const questions = lazy(() =>
  z
    .array(question())
    .min(1)
    .max(40)
    .superRefine((list, c) => {
      const seen = new Map<string, Question>();
      list.forEach((q, i) => {
        const bad = (message: string) => c.addIssue({ code: 'custom', message, path: [i] });
        if (seen.has(q.id)) bad('question_repeated');
        const choice = q.type === 'choice' || q.type === 'multi';
        if (choice && q.options.length < 2) bad('options_missing');
        if (new Set(q.options.map((o) => o.id)).size !== q.options.length) bad('option_repeated');
        if (q.flag.some((f) => !values(q).includes(f))) bad('flag_unknown');
        if (q.show_if) {
          const on = seen.get(q.show_if.question);
          if (!on || on.type === 'text' || !values(on).includes(q.show_if.value)) bad('condition_unknown');
        }
        seen.set(q.id, q);
      });
    }),
);

export const answers = lazy(() => z.record(key(), z.union([z.string().trim().max(2000), z.array(key()).max(20)])).refine((a) => Object.keys(a).length <= 40));
export type Answers = z.output<ReturnType<typeof answers>>;

const has = (value: Answers[string] | undefined, wanted: string) => (Array.isArray(value) ? value.includes(wanted) : value === wanted);

/**
 * Check answers against the form. Answers to questions that were not shown are dropped, so a changed
 * earlier answer never leaves something behind. Returns which answers need attention, never a verdict.
 */
export function evaluate(list: readonly Question[], given: Answers): { answers: Answers; flagged: string[] } {
  const kept: Answers = {};
  const flagged: string[] = [];
  for (const q of list) {
    if (q.show_if && !has(kept[q.show_if.question], q.show_if.value)) continue;
    const a = given[q.id];
    const empty = a === undefined || a.length === 0;
    if (empty) {
      if (q.required) throw invalid('answer_required', { question: q.id });
      continue;
    }
    const picks = Array.isArray(a) ? a : [a];
    if (Array.isArray(a) !== (q.type === 'multi') || (q.type !== 'text' && picks.some((p) => !values(q).includes(p)))) throw invalid('answer_invalid', { question: q.id });
    kept[q.id] = a;
    if (q.type === 'text' ? q.flag.length > 0 : picks.some((p) => q.flag.includes(p))) flagged.push(q.id);
  }
  return { answers: kept, flagged };
}

/** What someone filling in the form gets. Which answers raise attention is not given away. */
export const publicQuestions = (list: readonly Question[]) =>
  list.map((q) => ({
    id: q.id,
    type: q.type,
    label: { id: q.label_id, en: q.label_en },
    hint: { id: q.hint_id, en: q.hint_en },
    options: q.options.map((o) => ({ id: o.id, label: { id: o.label_id, en: o.label_en } })),
    required: q.required,
    showIf: q.show_if,
  }));
