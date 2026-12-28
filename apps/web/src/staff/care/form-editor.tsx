import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, LockKeyhole, Plus, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useParams } from 'react-router';
import { toast } from 'sonner';
import { PageHeader } from '@/components/chrome';
import { useCheck } from '@/components/form-sheet';
import { Badge, Button, Choices, Confirm, Empty, Field, Group, Input, Loaded, Note, Refused, Switch } from '@/components/ui';
import { get, send } from '@/lib/api';
import { useGoOn } from '@/lib/go';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useUnsaved } from '@/lib/unsaved';
import { QuestionForm } from '@/site/care/questions';
import { workKey } from './data.ts';
import { asClientSees, type Draft, earlierUses, freshId, moveIsSafe, type Question, QuestionSheet, withoutQuestion } from './form-question.tsx';
import { Back, Line, Lines, Section } from './parts.tsx';

interface Version {
  id: string;
  key: string;
  number: number;
  title: { id: string; en: string };
  questions: Question[];
  reReview: boolean;
  audience: 'client' | 'team';
  state: 'draft' | 'published';
  createdAt: number;
}

export default function FormEditorPage() {
  const { formKey = '' } = useParams();
  const b = useBranch();
  const isNew = formKey === 'new';
  const q = useQuery({
    queryKey: [...workKey(b.id), 'form', formKey],
    queryFn: () => get<{ versions: Version[] }>(`/v1/forms/${formKey}`),
    enabled: !isNew,
    refetchOnWindowFocus: false,
  });
  if (isNew) return <Editor formKey={null} versions={[]} />;
  return <Loaded query={q}>{(d) => <Editor key={d.versions[0]?.id} formKey={formKey} versions={d.versions} />}</Loaded>;
}

/** The address of a form is only used by the system, so nobody has to think of one. */
function newKey(title: string): string {
  const words = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+|-+$/g, '')
    .slice(0, 28);
  return `${words || 'form'}-${freshId('x').slice(2)}`;
}

function Editor({ formKey, versions }: { formKey: string | null; versions: Version[] }) {
  const { t, pick, date, problem } = useI18n();
  const b = useBranch();
  const go = useGoOn();
  const queries = useQueryClient();
  const draft = versions.find((v) => v.state === 'draft') ?? null;
  const published = versions.filter((v) => v.state === 'published');
  const from = draft ?? published[0];
  const [form, setForm] = useState<Draft>(() => ({
    titleId: from?.title.id ?? '',
    titleEn: from?.title.en ?? '',
    audience: from?.audience ?? 'client',
    reReview: draft?.reReview ?? true,
    questions: from?.questions ?? [],
  }));
  const [saved, setSaved] = useState(JSON.stringify(form));
  const [editing, setEditing] = useState<Question | 'new' | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = (part: Partial<Draft>) => setForm((f) => ({ ...f, ...part }));
  const changed = JSON.stringify(form) !== saved;
  useUnsaved(changed);
  const complete = Boolean(form.titleId.trim() && form.titleEn.trim() && form.questions.length);
  const page = useRef<HTMLFormElement>(null);
  const { refused, check } = useCheck();
  /** Both buttons stand at the top of the page and lead to what is missing. */
  const whenComplete = (go: () => void) => page.current && check(page.current, go);

  const store = async (publish: boolean) => {
    setBusy(true);
    const key = formKey ?? newKey(form.titleEn);
    try {
      let id = draft?.id ?? null;
      if (changed || !id) id = (await send<{ id: string }>('PUT', `/v1/forms/${key}/draft`, { ...form, draftId: draft?.id ?? null, isNew: formKey === null })).id;
      if (publish) await send('POST', `/v1/forms/${key}/publish`, { draftId: id });
      toast.success(t(publish ? 'care.forms.published' : 'care.forms.draft_saved'));
      // At once, so the move to the new form's own address below is not taken for leaving unsaved work.
      flushSync(() => setSaved(JSON.stringify(form)));
      setPublishing(false);
      await queries.invalidateQueries({ queryKey: workKey(b.id) });
      if (formKey === null) go(`/team/forms/${key}`, { replace: true });
    } catch (e) {
      toast.error(problem(e));
    } finally {
      setBusy(false);
    }
  };
  const move = (i: number, by: number) => {
    const list = [...form.questions];
    const [q] = list.splice(i, 1);
    if (q) list.splice(i + by, 0, q);
    set({ questions: list });
  };
  return (
    <>
      <PageHeader
        back={<Back to="/team/forms">{t('care.forms.title')}</Back>}
        title={formKey ? pick({ id: form.titleId, en: form.titleEn }) || t('care.forms.add') : t('care.forms.add')}
        description={
          published[0] ? t(draft ? 'care.forms.live_and_draft' : 'care.forms.live_since', { date: date(published[0].createdAt, b.timeZone, 'full') }) : t('care.forms.never_live')
        }
        actions={
          <>
            <Button variant="outline" disabled={complete && !changed} busy={busy} onClick={() => whenComplete(() => void store(false))}>
              {t('care.forms.save_draft')}
            </Button>
            <Button disabled={complete && !changed && !draft} onClick={() => whenComplete(() => setPublishing(true))}>
              {t('care.forms.publish')}
            </Button>
          </>
        }
      />
      <div className="grid gap-10 lg:grid-cols-[3fr_2fr]">
        <form ref={page} noValidate className="grid content-start gap-8" onSubmit={(e) => e.preventDefault()}>
          <Refused value={refused}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('care.forms.name_id')} needed={!form.titleId.trim() && t('common.wrong.missing')}>
                <Input maxLength={120} value={form.titleId} onChange={(e) => set({ titleId: e.target.value })} />
              </Field>
              <Field label={t('care.forms.name_en')} needed={!form.titleEn.trim() && t('common.wrong.missing')}>
                <Input maxLength={120} value={form.titleEn} onChange={(e) => set({ titleEn: e.target.value })} />
              </Field>
            </div>
            <div className="grid gap-2">
              <p className="font-bold">{t('care.forms.who')}</p>
              <Choices
                label={t('care.forms.who')}
                value={form.audience}
                onValue={(audience) => set({ audience })}
                options={[
                  { value: 'client', label: t('care.forms.by_client'), hint: t('care.forms.by_client_hint') },
                  { value: 'team', label: t('care.forms.by_team'), hint: t('care.forms.by_team_hint') },
                ]}
              />
            </div>
            {published.length > 0 && (
              <Switch label={t('care.forms.again')} hint={t('care.forms.again_hint')} checked={form.reReview} onCheckedChange={(reReview) => set({ reReview })} />
            )}
            <Group label={<span className="sr-only">{t('care.forms.questions')}</span>} needed={!form.questions.length && t('care.forms.need_question')}>
              <Section
                title={t('care.forms.questions')}
                action={
                  form.questions.length < 40 && (
                    <Button variant="outline" onClick={() => setEditing('new')}>
                      <Plus aria-hidden /> {t('care.question.add')}
                    </Button>
                  )
                }
              >
                {form.questions.length === 0 ? (
                  <Empty title={t('care.forms.no_questions')}>{t('care.forms.no_questions_hint')}</Empty>
                ) : (
                  <Lines label={t('care.forms.questions')}>
                    {form.questions.map((q, i) => {
                      const name = pick({ id: q.label_id, en: q.label_en });
                      const on = q.show_if && form.questions.find((x) => x.id === q.show_if?.question);
                      return (
                        <Line
                          key={q.id}
                          title={name}
                          detail={
                            <>
                              <p>
                                {t(`care.question.type.${q.type}`)}
                                {!q.required && `, ${t('common.optional')}`}
                              </p>
                              {on && <p>{t('care.question.shown_if', { question: pick({ id: on.label_id, en: on.label_en }) })}</p>}
                              <p className="mt-1 flex flex-wrap gap-2">
                                {q.restricted ? <Badge icon={LockKeyhole}>{t('care.question.private')}</Badge> : <Badge>{t('care.question.shared')}</Badge>}
                                {q.flag.length > 0 && <Badge tone="attention">{t('care.question.flags')}</Badge>}
                              </p>
                            </>
                          }
                          end={
                            <>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={t('care.question.up', { name })}
                                disabled={!moveIsSafe(form.questions, i, -1)}
                                onClick={() => move(i, -1)}
                              >
                                <ArrowUp aria-hidden />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={t('care.question.down', { name })}
                                disabled={!moveIsSafe(form.questions, i, 1)}
                                onClick={() => move(i, 1)}
                              >
                                <ArrowDown aria-hidden />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={t('care.question.remove', { name })}
                                disabled={earlierUses(form.questions, q.id)}
                                onClick={() => set({ questions: withoutQuestion(form.questions, q.id) })}
                              >
                                <Trash2 aria-hidden />
                              </Button>
                              <Button variant="outline" onClick={() => setEditing(q)}>
                                {t('common.edit')}
                                <span className="sr-only">: {name}</span>
                              </Button>
                            </>
                          }
                        />
                      );
                    })}
                  </Lines>
                )}
              </Section>
            </Group>
          </Refused>
        </form>
        <div className="grid content-start gap-3">
          <h2>{t('care.forms.preview')}</h2>
          <div className="rounded-xl border border-border bg-card p-5">
            {form.questions.length ? (
              <QuestionForm key={JSON.stringify(form.questions)} preview questions={asClientSees(form.questions)} action="" onSend={() => undefined} />
            ) : (
              <p className="text-muted-foreground">{t('care.forms.preview_empty')}</p>
            )}
          </div>
        </div>
      </div>
      {editing && (
        <QuestionSheet
          list={form.questions}
          question={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSave={(q) => {
            set({ questions: form.questions.some((x) => x.id === q.id) ? form.questions.map((x) => (x.id === q.id ? q : x)) : [...form.questions, q] });
            setEditing(null);
          }}
        />
      )}
      <Confirm
        open={publishing}
        onOpenChange={setPublishing}
        destructive={false}
        title={t('care.forms.publish_title')}
        body={
          <div className="grid gap-3">
            <p>{t('care.forms.publish_hint')}</p>
            {published.length > 0 && <Note tone={form.reReview ? 'attention' : 'info'}>{t(form.reReview ? 'care.forms.publish_again' : 'care.forms.publish_keep')}</Note>}
          </div>
        }
        action={t('care.forms.publish')}
        busy={busy}
        onConfirm={() => store(true)}
      />
    </>
  );
}
