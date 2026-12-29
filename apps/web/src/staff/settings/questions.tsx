import { ArrowDown, ArrowUp, Plus } from 'lucide-react';
import { useState } from 'react';
import { Button, Confirm, Empty, Sheet } from '@/components/ui';
import { firstWrong } from '@/lib/first-wrong';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { TwoLanguages } from '../menu/fields.tsx';
import { List, Row, Section } from '../stock/parts.tsx';
import { type Outlet, type Question, useOutletKeys } from './data.ts';

const MOST = 15;

/** What clients often ask, answered once. They read it on the home page and in search results. */
export function Questions({ outlet: o }: { outlet: Outlet }) {
  const { t, pick } = useI18n();
  const b = useBranch();
  const { items, version } = o.questions;
  const [editing, setEditing] = useState<number | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const save = useAction({
    refresh: useOutletKeys(),
    onDone: () => {
      setEditing(null);
      setRemoving(null);
    },
  });
  const put = (next: Question[]) => save.run({ method: 'PUT', path: `/v1/branches/${b.id}/questions`, body: { items: next, version } });
  const move = (i: number, by: number) => {
    const next = [...items];
    const [x] = next.splice(i, 1);
    if (x) next.splice(i + by, 0, x);
    put(next);
  };
  const asked = (q: Question) => pick({ id: q.questionId, en: q.questionEn });
  const gone = removing === null ? undefined : items[removing];
  return (
    <div className="max-w-2xl">
      <Section
        title={t('settings.questions')}
        hint={t('settings.questions_hint')}
        action={
          items.length < MOST && (
            <Button variant="outline" onClick={() => setEditing(items.length)}>
              <Plus aria-hidden /> {t('settings.question_add')}
            </Button>
          )
        }
      >
        {items.length === 0 ? (
          <Empty title={t('settings.questions_none')}>{t('settings.questions_none_hint')}</Empty>
        ) : (
          <List label={t('settings.questions')}>
            {items.map((q, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the same question can be written twice, so its place is part of its identity
              <Row key={`${q.questionId}${i}`} title={asked(q)} detail={<p className="whitespace-pre-line">{pick({ id: q.answerId, en: q.answerEn })}</p>}>
                <div className="mt-1 flex flex-wrap items-center gap-x-1">
                  <Button variant="ghost" size="icon" aria-label={t('menu.step_up', { name: asked(q) })} disabled={i === 0 || save.busy} onClick={() => move(i, -1)}>
                    <ArrowUp aria-hidden />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('menu.step_down', { name: asked(q) })}
                    disabled={i === items.length - 1 || save.busy}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown aria-hidden />
                  </Button>
                  <Button variant="ghost" aria-label={`${t('common.edit')}: ${asked(q)}`} onClick={() => setEditing(i)}>
                    {t('common.edit')}
                  </Button>
                  <Button variant="ghost" aria-label={`${t('common.remove')}: ${asked(q)}`} onClick={() => setRemoving(i)}>
                    {t('common.remove')}
                  </Button>
                </div>
              </Row>
            ))}
          </List>
        )}
        {items.length >= MOST && <p className="mt-3 text-muted-foreground">{t('settings.questions_full', { n: MOST })}</p>}
      </Section>
      {editing !== null && (
        <QuestionForm
          key={editing}
          question={items[editing] ?? null}
          busy={save.busy}
          onClose={() => setEditing(null)}
          onSave={(q) => put(editing < items.length ? items.map((x, i) => (i === editing ? q : x)) : [...items, q])}
        />
      )}
      {gone && (
        <Confirm
          open
          onOpenChange={() => setRemoving(null)}
          title={t('settings.question_remove_ask')}
          body={asked(gone)}
          action={t('common.remove')}
          busy={save.busy}
          onConfirm={() => put(items.filter((_, i) => i !== removing))}
        />
      )}
    </div>
  );
}

function QuestionForm({ question: q, busy, onClose, onSave }: { question: Question | null; busy: boolean; onClose(): void; onSave(q: Question): void }) {
  const { t } = useI18n();
  // A text that was borrowed from the other language is shown as empty, as it was typed.
  const [f, setF] = useState({
    questionId: q?.questionId ?? '',
    questionEn: q && q.questionEn !== q.questionId ? q.questionEn : '',
    answerId: q?.answerId ?? '',
    answerEn: q && q.answerEn !== q.answerId ? q.answerEn : '',
  });
  const [tried, setTried] = useState(false);
  const both = (id: string, en: string) => [id.trim() || en.trim(), en.trim() || id.trim()] as const;
  const [questionId, questionEn] = both(f.questionId, f.questionEn);
  const [answerId, answerEn] = both(f.answerId, f.answerEn);
  const bind = (k: 'question' | 'answer') => ({
    id: f[`${k}Id`],
    en: f[`${k}En`],
    onId: (v: string) => setF((x) => ({ ...x, [`${k}Id`]: v })),
    onEn: (v: string) => setF((x) => ({ ...x, [`${k}En`]: v })),
  });
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t(q ? 'settings.question_edit' : 'settings.question_add')}
      footer={
        <Button type="submit" form="question" busy={busy}>
          {t('common.save')}
        </Button>
      }
    >
      <form
        id="question"
        noValidate
        className="@container grid gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          setTried(true);
          if (!questionId || !answerId) return firstWrong(e.currentTarget);
          onSave({ questionId, questionEn, answerId, answerEn });
        }}
      >
        <TwoLanguages label={t('settings.question')} max={120} error={tried && !questionId ? t('settings.question_needed') : undefined} {...bind('question')} />
        <TwoLanguages
          label={t('settings.answer')}
          hint={t('settings.answer_hint')}
          max={600}
          long
          error={tried && !answerId ? t('settings.answer_needed') : undefined}
          {...bind('answer')}
        />
      </form>
    </Sheet>
  );
}
