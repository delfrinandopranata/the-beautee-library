import { useQuery } from '@tanstack/react-query';
import { CircleAlert, CircleCheck, CircleDashed, CircleX, Eye } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Badge, Button, Choices, Field, Loaded, Sheet, Textarea, type Tone } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { QuestionForm } from '@/site/care/questions';
import { type Check, type CheckStatus, carePath, type IntakeAnswers, PRIVATE, useCareAction, type Work, workKey } from './data.ts';
import { Line, Lines, Section } from './parts.tsx';

const LOOK: Record<CheckStatus, { tone: Tone; icon: typeof CircleCheck }> = {
  ok: { tone: 'success', icon: CircleCheck },
  missing: { tone: 'attention', icon: CircleDashed },
  pending: { tone: 'attention', icon: Eye },
  outdated: { tone: 'attention', icon: CircleAlert },
  expired: { tone: 'attention', icon: CircleAlert },
  deferred: { tone: 'destructive', icon: CircleX },
};

/** What a person still has to look at before work starts. It reports, and never judges. */
export function ReadyPanel({ w }: { w: Work }) {
  const { t, pick } = useI18n();
  const b = useBranch();
  const [review, setReview] = useState<Check | null>(null);
  const [fill, setFill] = useState<Check | null>(null);
  const [override, setOverride] = useState(false);
  const send = useCareAction({ success: 'care.form.stored', onDone: () => setFill(null) });
  const open = w.state === 'confirmed' || w.state === 'arrived' || w.state === 'in_service';
  const blocked = w.checks.some((c) => c.status === 'deferred');
  return (
    <Section title={t('care.check.title')} hint={t(blocked ? 'care.check.deferred_hint' : w.ready ? 'care.check.ready' : 'care.check.hint')}>
      <Lines label={t('care.check.title')}>
        {w.checks.map((c) => {
          const look = LOOK[c.status];
          const again = ['missing', 'outdated', 'expired', 'deferred'].includes(c.status);
          return (
            <Line
              key={c.formKey}
              title={pick(c.title)}
              detail={c.flagged > 0 && w.mine ? t('care.check.flagged', { n: c.flagged }) : c.overridden ? t('care.check.accepted') : undefined}
              end={
                <>
                  <Badge tone={look.tone} icon={look.icon}>
                    {t(`care.check.${c.status}`)}
                  </Badge>
                  {open && c.status === 'pending' && w.privateOpen && (
                    <Button onClick={() => setReview(c)}>
                      {t('care.check.review')}
                      <span className="sr-only">: {pick(c.title)}</span>
                    </Button>
                  )}
                  {open && again && c.audience === 'team' && w.privateOpen && (
                    <Button variant="outline" onClick={() => setFill(c)}>
                      {t('care.form.fill')}
                      <span className="sr-only">: {pick(c.title)}</span>
                    </Button>
                  )}
                  {open && again && c.audience === 'client' && (
                    <Button asChild variant="outline">
                      <Link to={`/team/care/${w.id}/client`}>{t('care.check.ask_client')}</Link>
                    </Button>
                  )}
                </>
              }
            />
          );
        })}
      </Lines>
      {w.supervisor && !w.ready && !blocked && (w.state === 'confirmed' || w.state === 'arrived') && (
        <Button variant="outline" className="justify-self-start" onClick={() => setOverride(true)}>
          {t('care.override.action')}
        </Button>
      )}
      {review && <Review w={w} check={review} onClose={() => setReview(null)} />}
      <Sheet open={fill !== null} onOpenChange={(v) => !v && setFill(null)} title={pick(fill?.title)} description={t('care.form.team_hint')}>
        {fill && (
          <QuestionForm
            questions={fill.questions}
            action={t('care.form.store')}
            busy={send.busy}
            onSend={(answers) => send.run({ path: `/v1/branches/${b.id}/visits/${w.id}/client-care/forms`, body: { templateId: fill.templateId, answers } })}
          />
        )}
      </Sheet>
      {override && <Override w={w} onClose={() => setOverride(false)} />}
    </Section>
  );
}

function Override({ w, onClose }: { w: Work; onClose(): void }) {
  const { t, pick } = useI18n();
  const b = useBranch();
  const [reason, setReason] = useState('');
  const act = useCareAction({ success: 'care.override.done', onDone: onClose });
  return (
    <Sheet
      open
      onOpenChange={onClose}
      side="center"
      title={t('care.override.title')}
      description={t('care.override.hint')}
      footer={
        <Button
          busy={act.busy}
          disabled={!reason.trim()}
          onClick={() => act.run({ path: `${carePath(b.id, w.id)}/override`, body: { reason: reason.trim(), version: w.version } })}
        >
          {t('care.override.action')}
        </Button>
      }
    >
      <ul className="mb-4 list-disc pl-5">
        {w.checks
          .filter((c) => c.status !== 'ok')
          .map((c) => (
            <li key={c.formKey}>
              {pick(c.title)}: {t(`care.check.${c.status}`).toLowerCase()}
            </li>
          ))}
      </ul>
      <Field label={t('common.reason')} hint={t('care.override.reason_hint')}>
        <Textarea maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </Sheet>
  );
}

export function IntakeList({ intake }: { intake: IntakeAnswers }) {
  const { t, pick } = useI18n();
  return (
    <dl className="grid gap-3">
      {intake.answers.map((a) => (
        <div key={a.id} className={a.flagged ? 'rounded-lg bg-attention-soft px-3 py-2 text-attention' : 'px-3'}>
          <dt>{pick(a.question)}</dt>
          <dd className="flex items-start gap-2 font-bold break-words">
            {a.flagged && <CircleAlert className="mt-0.5 size-5 shrink-0" role="img" aria-label={t('care.check.look')} />}
            {pick(a.answer)}
          </dd>
        </div>
      ))}
      {intake.answers.length === 0 && <p className="text-muted-foreground">{t('care.form.no_answers')}</p>}
    </dl>
  );
}

function Review({ w, check, onClose }: { w: Work; check: Check; onClose(): void }) {
  const { t, pick, date, time } = useI18n();
  const b = useBranch();
  const [decision, setDecision] = useState<'reviewed' | 'deferred' | null>(null);
  const [note, setNote] = useState('');
  const q = useQuery({ queryKey: [...workKey(b.id), 'private', 'intakes', w.id], queryFn: () => get<{ intakes: IntakeAnswers[] }>(`${carePath(b.id, w.id)}/intakes`), ...PRIVATE });
  const intake = q.data?.intakes.find((i) => i.formKey === check.formKey && i.review === 'pending');
  const act = useCareAction({ success: decision === 'deferred' ? 'care.review.deferred' : 'care.review.done', onDone: onClose });
  const ready = decision !== null && (decision === 'reviewed' || note.trim().length > 0);
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={pick(check.title)}
      description={t('care.review.hint')}
      footer={
        <Button
          variant={decision === 'deferred' ? 'destructive' : 'default'}
          disabled={!ready || !intake}
          busy={act.busy}
          onClick={() => intake && act.run({ path: `${carePath(b.id, w.id)}/intakes/${intake.id}/review`, body: { decision, note: note.trim() } })}
        >
          {t(decision === 'deferred' ? 'care.review.defer' : 'care.review.confirm')}
        </Button>
      }
    >
      <Loaded query={q}>
        {() =>
          intake ? (
            <div className="grid gap-6">
              <p className="text-muted-foreground">{t('care.review.sent', { date: `${date(intake.submittedAt, w.timeZone)}, ${time(intake.submittedAt, w.timeZone)}` })}</p>
              <IntakeList intake={intake} />
              <div className="grid gap-2">
                <p className="font-bold">{t('care.review.decision')}</p>
                <Choices<'reviewed' | 'deferred'>
                  label={t('care.review.decision')}
                  value={decision}
                  onValue={setDecision}
                  options={[
                    { value: 'reviewed', label: t('care.review.confirm'), hint: t('care.review.confirm_hint') },
                    { value: 'deferred', label: t('care.review.defer'), hint: t('care.review.defer_hint') },
                  ]}
                />
              </div>
              <Field label={t('care.review.note')} hint={t('care.private_hint')} optional={decision !== 'deferred'}>
                <Textarea maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
              </Field>
            </div>
          ) : (
            <p>{t('care.review.nothing')}</p>
          )
        }
      </Loaded>
    </Sheet>
  );
}
