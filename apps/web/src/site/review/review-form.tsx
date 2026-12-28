import { useQuery } from '@tanstack/react-query';
import { Star } from 'lucide-react';
import { RadioGroup as R } from 'radix-ui';
import { type FormEvent, useCallback, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Missing, useMistakes } from '@/components/mistakes';
import { Badge, Button, Choices, Confirm, Field, Input, Note, PartFailed, Textarea } from '@/components/ui';
import { failing, get } from '@/lib/api';
import { cn } from '@/lib/cn';
import { homeZone } from '@/lib/currency';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { Stars } from '../../staff/clients/stars.tsx';

interface Mine {
  canReview: boolean;
  review: {
    rating: number;
    body: string;
    public: boolean;
    displayName: string;
    state: 'pending' | 'approved' | 'hidden';
    at: number;
    hidden: { reason: 'personal_data' | 'abusive' | 'not_about_visit' | 'client_asked'; note: string } | null;
    reply: { body: string; at: number } | null;
  } | null;
}
const RATINGS = [1, 2, 3, 4, 5] as const;

/** The heading takes the focus when the page was opened to write a review, for example from a message. */
function Heading() {
  const { t } = useI18n();
  const asked = useSearchParams()[0].has('review');
  const reach = useCallback(
    (h: HTMLHeadingElement | null) => {
      if (!h || !asked) return;
      h.focus({ preventScroll: true });
      h.scrollIntoView({ block: 'start' });
    },
    [asked],
  );
  return (
    <h2 ref={reach} tabIndex={-1} className="outline-none">
      {t('crm.my_review')}
    </h2>
  );
}

/** Review of one completed visit. Shows nothing while there is nothing to review. */
export function ReviewForm({ visitId }: { visitId: string }) {
  const { t } = useI18n();
  const q = useQuery({ queryKey: ['my-review', visitId], queryFn: () => get<Mine>(`/v1/visits/${encodeURIComponent(visitId)}/review`), retry: false });
  // A visit without a client has no review. Only a failure is worth a word.
  if (!q.data) return failing(q.error) ? <PartFailed query={q} part={t('crm.my_review')} /> : null;
  if (q.data.review) return <Written visitId={visitId} r={q.data.review} />;
  return q.data.canReview ? <Write visitId={visitId} /> : null;
}

function Write({ visitId }: { visitId: string }) {
  const { t } = useI18n();
  const [rating, setRating] = useState('');
  const [body, setBody] = useState('');
  const [publish, setPublish] = useState<'private' | 'public' | null>(null);
  const [name, setName] = useState('');
  const [tried, setTried] = useState(false);
  const save = useAction({ refresh: [['my-review', visitId]], success: 'crm.my_review_sent' });
  const mistakes = useMistakes([
    { place: 'review-rating', label: t('crm.my_rating'), wrong: !rating },
    { place: 'review-readers', label: t('crm.who_reads'), wrong: !publish },
  ]);
  const noRating = tried && !rating;
  const noReaders = tried && !publish;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (mistakes.stop() || !publish) return;
    save.run({
      path: `/v1/visits/${encodeURIComponent(visitId)}/review`,
      body: { rating: Number(rating), body: body.trim(), publish: publish === 'public', displayName: publish === 'public' ? name.trim() : '' },
    });
  };
  return (
    <section className="mt-2">
      <Heading />
      <p className="mb-4 text-muted-foreground">{t('crm.my_review_hint')}</p>
      <form onSubmit={submit} className="grid gap-5">
        {mistakes.list}
        <fieldset id="review-rating" aria-labelledby="rating-label" aria-describedby={noRating ? 'review-rating-error' : undefined}>
          <p id="rating-label" className="mb-1 font-bold">
            {t('crm.my_rating')}
          </p>
          <R.Root value={rating} onValueChange={setRating} aria-labelledby="rating-label" className="flex gap-1">
            {RATINGS.map((n) => (
              <R.Item key={n} value={String(n)} aria-label={t('crm.rating_of', { n })} className="flex size-12 items-center justify-center rounded-lg hover:bg-secondary">
                <Star className={cn('size-7', n <= Number(rating) ? 'fill-primary text-primary' : 'text-input')} aria-hidden />
              </R.Item>
            ))}
          </R.Root>
          {rating && <p>{t(`crm.rating_word.${Number(rating) as (typeof RATINGS)[number]}`)}</p>}
          {noRating && <Missing id="review-rating-error">{t('crm.rating_needed')}</Missing>}
        </fieldset>
        <Field label={t('crm.my_words')} optional>
          <Textarea rows={4} maxLength={1500} value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
        <fieldset id="review-readers" aria-label={t('crm.who_reads')} aria-describedby={noReaders ? 'review-readers-error' : undefined} className="grid gap-2">
          <p className="font-bold" aria-hidden>
            {t('crm.who_reads')}
          </p>
          <Choices
            label={t('crm.who_reads')}
            value={publish}
            onValue={(v) => setPublish(v)}
            options={[
              { value: 'private', label: t('crm.review_private'), hint: t('crm.review_private_hint') },
              { value: 'public', label: t('crm.review_public'), hint: t('crm.review_public_hint') },
            ]}
          />
          {noReaders && <Missing id="review-readers-error">{t('crm.who_reads_needed')}</Missing>}
        </fieldset>
        {publish === 'public' && (
          <Field label={t('crm.display_name')} hint={t('crm.display_name_hint')} optional>
            <Input maxLength={40} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
        )}
        <Button type="submit" className="justify-self-start" busy={save.busy}>
          {t(publish === 'public' ? 'crm.review_send_public' : 'crm.review_send')}
        </Button>
      </form>
    </section>
  );
}

function Written({ visitId, r }: { visitId: string; r: NonNullable<Mine['review']> }) {
  const { t, date } = useI18n();
  const [asking, setAsking] = useState(false);
  const off = useAction({ refresh: [['my-review', visitId]], success: 'crm.my_review_off', onDone: () => setAsking(false) });
  const state = !r.public ? 'private' : r.state;
  return (
    <section className="grid justify-items-start gap-2">
      <Heading />
      <Stars rating={r.rating} />
      {r.body && <p className="max-w-prose whitespace-pre-line break-words">{r.body}</p>}
      <Badge tone={state === 'approved' ? 'success' : 'neutral'}>{t(`crm.my_review_state.${state}`)}</Badge>
      {r.hidden && (
        <Note title={t('crm.my_review_hidden_why', { reason: t(`crm.hide.${r.hidden.reason}`) })}>
          {r.hidden.note} {t('crm.hidden_counts')}
        </Note>
      )}
      {r.reply && (
        <div className="my-2 border-l-2 border-accent pl-4">
          <h3 className="font-sans text-base font-bold">{t('crm.salon_answer', { date: date(r.reply.at, homeZone(), 'medium') })}</h3>
          <p className="max-w-prose whitespace-pre-line break-words">{r.reply.body}</p>
        </div>
      )}
      {r.public && (
        <Button variant="outline" onClick={() => setAsking(true)}>
          {t('crm.my_review_withdraw')}
        </Button>
      )}
      <Confirm
        open={asking}
        onOpenChange={setAsking}
        title={t('crm.my_review_withdraw_title')}
        body={t('crm.my_review_withdraw_body')}
        action={t('crm.my_review_withdraw')}
        busy={off.busy}
        onConfirm={() => off.run({ path: `/v1/visits/${encodeURIComponent(visitId)}/review/withdraw` })}
      />
    </section>
  );
}
