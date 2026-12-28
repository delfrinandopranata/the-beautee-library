import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { FormSheet } from '@/components/form-sheet';
import { Badge, Button, Choices, Empty, Field, Group, Loaded, Note, Sheet, TabPanel, Tabs, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { More } from '../more.tsx';
import { longer, useShown } from '../shown.ts';
import { List } from '../stock/parts.tsx';
import { useDay, useOutlet } from './data.ts';
import { Stars } from './stars.tsx';

const SHOW = ['waiting', 'published', 'hidden', 'private'] as const;
type Show = (typeof SHOW)[number];
export const HIDE = ['personal_data', 'abusive', 'not_about_visit', 'client_asked'] as const;
type Hide = (typeof HIDE)[number];
interface Review {
  id: string;
  rating: number;
  body: string;
  displayName: string;
  private: boolean;
  at: number;
  code: string;
  starts: number;
  clientId: string;
  client: string;
  staff: string | null;
  caseState: string | null;
  caseId: string | null;
  reply: string;
  repliedAt: number | null;
  repliedBy: string | null;
  decision: { reason: Hide | ''; note: string; at: number; by: string | null } | null;
}

export default function ReviewsPage() {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const [params, setParams] = useSearchParams();
  const show: Show = SHOW.find((s) => s === params.get('show')) ?? 'waiting';
  const [hide, setHide] = useState<Review | null>(null);
  const [answer, setAnswer] = useState<Review | null>(null);
  const refresh = [['reviews', branch.id]];
  const shown = useShown(50, show);
  const q = useQuery({
    ...longer(['reviews', branch.id, show], shown.n),
    queryFn: () => get<{ items: Review[]; more: boolean; counts: Record<Show, number> }>(at(`reviews?show=${show}&shown=${shown.n}`)),
  });
  const publish = useAction({ refresh, success: 'crm.review_published' });
  return (
    <div className="max-w-3xl">
      <PageHeader title={t('crm.reviews')} description={t('crm.reviews_hint')} />
      <Tabs
        label={t('crm.reviews')}
        value={show}
        onValue={(v) => setParams({ show: v }, { replace: true, preventScrollReset: true })}
        tabs={SHOW.map((s) => ({ value: s, label: q.data ? `${t(`crm.review_tab.${s}`)} (${q.data.counts[s]})` : t(`crm.review_tab.${s}`) }))}
      >
        <TabPanel value={show}>
          <p className="mb-4 text-muted-foreground">{t(`crm.review_about.${show}`)}</p>
          <Loaded query={q}>
            {({ items }) =>
              items.length ? (
                <List label={t(`crm.review_tab.${show}`)}>
                  {items.map((r) => (
                    <Item
                      key={r.id}
                      r={r}
                      show={show}
                      busy={publish.busy}
                      onHide={() => setHide(r)}
                      onAnswer={() => setAnswer(r)}
                      onPublish={() => publish.run({ path: at(`reviews/${r.id}/decision`), body: { to: 'approved' } })}
                    />
                  ))}
                </List>
              ) : (
                <Empty title={t(`crm.review_none.${show}`)}>{show === 'waiting' && t('crm.review_none_hint')}</Empty>
              )
            }
          </Loaded>
          {q.data && <More more={q.data.more} shown={shown} busy={q.isPlaceholderData} />}
        </TabPanel>
      </Tabs>
      {hide && <HideSheet review={hide} onClose={() => setHide(null)} />}
      {answer && <AnswerSheet review={answer} onClose={() => setAnswer(null)} />}
    </div>
  );
}

function Item({ r, show, busy, onHide, onAnswer, onPublish }: { r: Review; show: Show; busy: boolean; onHide(): void; onAnswer(): void; onPublish(): void }) {
  const { t } = useI18n();
  const day = useDay();
  return (
    <li className="px-4 py-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Stars rating={r.rating} />
        {r.caseState && <Badge tone={r.caseState === 'resolved' ? 'success' : 'attention'}>{t(r.caseState === 'resolved' ? 'crm.case_done' : 'crm.case_open')}</Badge>}
        {r.caseId && (
          <Link className="inline-flex min-h-11 items-center underline underline-offset-4" to={`/team/cases/${r.caseId}`}>
            {t('crm.review_case')}
          </Link>
        )}
      </div>
      {r.body ? <p className="mt-2 max-w-prose whitespace-pre-line break-words">{r.body}</p> : <p className="mt-2 text-muted-foreground">{t('crm.review_no_words')}</p>}
      <p className="mt-2 text-sm text-muted-foreground">
        <Link className="underline underline-offset-4" to={`/team/clients/${r.clientId}`}>
          {r.client}
        </Link>
        , {t('crm.review_visit', { date: day(r.starts), code: r.code })}
        {r.staff && ` ${t('crm.with', { staff: r.staff.split(',').join(', ') })}`}.
        {!r.private && ` ${r.displayName ? t('crm.review_shown_as', { name: r.displayName }) : t('crm.review_no_name')}`}
      </p>
      {show === 'hidden' && r.decision?.reason && (
        <Note className="mt-3" title={t(`crm.hide.${r.decision.reason}`)}>
          {r.decision.note} {t('crm.decided_by', { name: r.decision.by ?? t('crm.someone'), date: day(r.decision.at) })}
        </Note>
      )}
      {r.reply && (
        <div className="mt-3 border-l-2 border-accent pl-4">
          <p className="max-w-prose whitespace-pre-line break-words">{r.reply}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t('crm.review_replied_by', { name: r.repliedBy ?? t('crm.someone'), date: day(r.repliedAt ?? r.at) })}</p>
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {(show === 'waiting' || show === 'hidden') && (
          <Button busy={busy} onClick={onPublish}>
            {t('crm.review_publish')}
          </Button>
        )}
        <Button variant="outline" onClick={onAnswer}>
          {t(r.reply ? 'crm.review_reply_edit' : 'crm.review_reply')}
        </Button>
        {(show === 'waiting' || show === 'published') && (
          <Button variant="outline" onClick={onHide}>
            {t('crm.review_hide')}
          </Button>
        )}
      </div>
    </li>
  );
}

function HideSheet({ review, onClose }: { review: Review; onClose(): void }) {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const [reason, setReason] = useState<Hide | null>(null);
  const [note, setNote] = useState('');
  const save = useAction({ refresh: [['reviews', branch.id]], success: 'crm.review_hidden', onDone: onClose });
  return (
    <FormSheet
      side="center"
      title={t('crm.review_hide')}
      description={t('crm.review_hide_hint')}
      action={t('crm.review_hide')}
      busy={save.busy}
      onClose={onClose}
      onSave={() => save.run({ path: at(`reviews/${review.id}/decision`), body: { to: 'hidden', reason, note: note.trim() } })}
    >
      <Group label={t('common.reason')} needed={!reason && t('common.wrong.choose')}>
        <Choices label={t('common.reason')} value={reason} onValue={(v) => setReason(v)} options={HIDE.map((x) => ({ value: x, label: t(`crm.hide.${x}`) }))} />
      </Group>
      <Field label={t('crm.hide_note')} needed={note.trim().length < 5 && t('common.wrong.short', { n: 5 })} hint={t('crm.hide_note_hint')}>
        <Textarea maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormSheet>
  );
}

function AnswerSheet({ review, onClose }: { review: Review; onClose(): void }) {
  const { t } = useI18n();
  const { branch, at } = useOutlet();
  const [body, setBody] = useState(review.reply);
  const save = useAction({ refresh: [['reviews', branch.id]], success: 'crm.review_replied', onDone: onClose });
  const words = body.trim();
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      side="center"
      title={t(review.reply ? 'crm.review_reply_edit' : 'crm.review_reply')}
      description={t(review.private ? 'crm.review_reply_private' : 'crm.review_reply_public')}
      footer={
        <Button
          disabled={words === review.reply}
          busy={save.busy}
          onClick={() => save.run({ path: at(`reviews/${review.id}/reply`), body: { body: words, seen: review.repliedAt } })}
        >
          {t(review.reply ? 'common.save' : 'crm.review_reply_send')}
        </Button>
      }
    >
      <div className="grid gap-5">
        <div>
          <Stars rating={review.rating} />
          {review.body && <p className="mt-2 whitespace-pre-line break-words">{review.body}</p>}
        </div>
        <Field label={t('crm.review_reply_words')} hint={review.reply ? t('crm.review_reply_empty') : undefined}>
          <Textarea rows={5} maxLength={1000} value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}
