import { useState } from 'react';
import { Button, Choices, Confirm, Empty } from '@/components/ui';
import { isKey, useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { Section } from '../stock/parts.tsx';
import { type FailedTask, OPS, type Operations, useWords } from './data.ts';

const REASONS = ['done_by_hand', 'out_of_date', 'not_needed'] as const;
type Reason = (typeof REASONS)[number];
/** A task is tried this often before it needs a person. */
const TRIES = 6;

export function FailedTasks({ operations: o }: { operations: Operations }) {
  const { t, number } = useI18n();
  const { when } = useWords();
  const [leaving, setLeaving] = useState<FailedTask | null>(null);
  return (
    <Section
      title={t('system.tasks')}
      hint={o.queue.n === 0 ? t('system.waiting_none') : t('system.waiting', { n: number(o.queue.n), since: o.queue.since ? when(o.queue.since) : '' })}
    >
      {o.failed.length === 0 ? (
        <Empty title={t('system.failed_none')}>{t('system.failed_none_hint', { n: TRIES })}</Empty>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {o.failed.map((f) => (
            <Task key={f.id} task={f} onLeave={() => setLeaving(f)} />
          ))}
        </ul>
      )}
      {leaving && <Leave task={leaving} onClose={() => setLeaving(null)} />}
    </Section>
  );
}

function Task({ task: f, onLeave }: { task: FailedTask; onLeave(): void }) {
  const { t } = useI18n();
  const words = useWords();
  const retry = useAction({ refresh: [OPS], success: 'system.retried' });
  const key = `error.${f.reason}`;
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-60">
        <p className="font-bold">{words.task(f.topic)}</p>
        <p className="text-sm">{t(isKey(key) ? key : 'system.failed_why')}</p>
        <p className="text-sm text-muted-foreground">
          {t('system.failed_after', { when: words.when(f.failedAt), n: f.attempts })}
          {f.branch && `, ${f.branch}`}
        </p>
        <p className="text-sm break-all text-muted-foreground">{t('audit.reference', { code: f.requestId })}</p>
      </div>
      <div className="flex gap-2">
        <Button variant="ghost" onClick={onLeave}>
          {t('system.leave')}
        </Button>
        <Button variant="outline" busy={retry.busy} onClick={() => retry.run({ path: `/v1/ops/tasks/${f.id}/retry` })}>
          {t('system.retry')}
        </Button>
      </div>
    </li>
  );
}

function Leave({ task: f, onClose }: { task: FailedTask; onClose(): void }) {
  const { t } = useI18n();
  const [reason, setReason] = useState<Reason>('done_by_hand');
  const leave = useAction({ refresh: [OPS], success: 'system.left_done', onDone: onClose });
  return (
    <Confirm
      open
      onOpenChange={onClose}
      destructive={false}
      title={t('system.leave_ask')}
      body={t('system.leave_body')}
      action={t('system.leave_action')}
      busy={leave.busy}
      onConfirm={() => leave.run({ path: `/v1/ops/tasks/${f.id}/leave`, body: { reason } })}
    >
      <Choices<Reason> label={t('system.reason')} value={reason} onValue={setReason} options={REASONS.map((value) => ({ value, label: t(`system.reason.${value}`) }))} />
    </Confirm>
  );
}
