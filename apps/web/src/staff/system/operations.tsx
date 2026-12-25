import { RefreshCw } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Facts, Field, Input, Loaded, Note, Table } from '@/components/ui';
import { type MessageKey, useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { Section } from '../stock/parts.tsx';
import { type Operations, useOperations, useWords, type Warning } from './data.ts';
import { Drills } from './drills.tsx';
import { FailedTasks } from './failed-tasks.tsx';
import { TraceResult } from './trace.tsx';

export default function OperationsPage() {
  const { t, time } = useI18n();
  const b = useBranch();
  const query = useOperations();
  return (
    <>
      <PageHeader
        title={t('system.title')}
        description={t('system.lead')}
        actions={
          <Button variant="outline" busy={query.isFetching} onClick={() => query.refetch()}>
            {!query.isFetching && <RefreshCw aria-hidden />} {t('system.refresh')}
          </Button>
        }
      />
      <Loaded query={query}>
        {(o) => (
          <div className="max-w-4xl">
            <p className="-mt-3 mb-6 text-muted-foreground">{t('system.checked', { time: time(o.asOf, b.timeZone) })}</p>
            <Attention operations={o} />
            <Allowance operations={o} />
            <FailedTasks operations={o} />
            <Checks operations={o} />
            <Find />
            <Drills operations={o} />
            <Section title={t('system.app')}>
              <Facts
                items={[
                  { key: 'environment', label: t('system.environment'), value: t(`system.environment.${o.environment}`) },
                  { key: 'release', label: t('system.release'), value: <span className="break-all">{o.release}</span> },
                ]}
              />
              <p className="mt-4 flex flex-wrap gap-x-6">
                <Link className="inline-flex min-h-11 items-center underline underline-offset-4" to="/team/history?where=salon">
                  {t('system.see_history')}
                </Link>
                <Link className="inline-flex min-h-11 items-center underline underline-offset-4" to="/team/gallery">
                  {t('system.see_gallery')}
                </Link>
              </p>
            </Section>
          </div>
        )}
      </Loaded>
    </>
  );
}

const GO: Partial<Record<Warning, { to: string; label: MessageKey }>> = {
  allowance_critical: { to: '/team/day-sheet', label: 'system.go.allowance_critical' },
  late_money: { to: '/team/deposits', label: 'system.go.late_money' },
  unverified_money: { to: '/team/till', label: 'system.go.unverified_money' },
  book_gaps: { to: '/team/ledger', label: 'system.go.book_gaps' },
  throttled: { to: '/team/access', label: 'system.go.throttled' },
};
const URGENT: readonly Warning[] = ['allowance_critical', 'failed_tasks', 'book_gaps', 'failures'];

function Attention({ operations: o }: { operations: Operations }) {
  const { t, number } = useI18n();
  const { when } = useWords();
  if (!o.warnings.length)
    return (
      <Note tone="success" className="mb-8" title={t('system.all_well')}>
        {t('system.all_well_hint')}
      </Note>
    );
  return (
    <Section title={t('system.attention')}>
      <ul className="grid gap-3">
        {o.warnings.map((w) => {
          const go = GO[w.kind];
          return (
            <li key={w.kind}>
              <Note
                tone={URGENT.includes(w.kind) ? 'destructive' : 'attention'}
                title={t(`system.warn.${w.kind}`, { n: number(w.n), since: w.since ? when(w.since) : '' })}
                action={
                  go && (
                    <Button asChild variant="outline">
                      <Link to={go.to}>{t(go.label)}</Link>
                    </Button>
                  )
                }
              >
                {t(`system.do.${w.kind}`)}
              </Note>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

const MEGABYTE = 1_000_000;

function Allowance({ operations: o }: { operations: Operations }) {
  const { t, number, time, zone, localDate } = useI18n();
  const b = useBranch();
  const today = o.days[0];
  const size = (n: number) => t('system.mb', { n: number(Math.round((n / MEGABYTE) * 10) / 10) });
  const rows = [
    { key: 'requests', used: today?.requests ?? 0, limit: o.limits.requests, text: number },
    { key: 'read', used: today?.read ?? 0, limit: o.limits.read, text: number },
    { key: 'written', used: today?.written ?? 0, limit: o.limits.written, text: number },
    { key: 'storage', used: o.storage, limit: o.limits.storage, text: size },
  ] as const;
  // The day of the allowance starts at midnight UTC.
  const reset = `${time(Math.ceil(o.asOf / 86_400) * 86_400, b.timeZone)} ${zone(b.timeZone)}`;
  return (
    <Section title={t('system.allowance')} hint={t('system.allowance_hint')}>
      <ul className="divide-y divide-border border-y border-border">
        {rows.map((r) => {
          const share = Math.min(1, (r.used ?? 0) / r.limit);
          return (
            <li key={r.key} className="grid gap-x-4 gap-y-1 py-3 sm:grid-cols-[12rem_1fr_6rem] sm:items-center">
              <span className="font-bold">{t(`system.limit.${r.key}`)}</span>
              {r.used === null ? (
                <span className="text-muted-foreground">{t('system.not_known')}</span>
              ) : (
                <>
                  <span>
                    <span className="tabular">{t('system.used_of', { used: r.text(r.used), limit: r.text(r.limit) })}</span>
                    <span aria-hidden className="mt-1 block h-1.5 rounded-full bg-muted forced-colors:outline">
                      <span data-ink className="block h-full rounded-full bg-primary" style={{ width: `${Math.max(share * 100, share > 0 ? 1 : 0)}%` }} />
                    </span>
                  </span>
                  <span className="tabular sm:text-right">{t('system.left', { n: number(Math.floor((1 - share) * 100)) })}</span>
                </>
              )}
            </li>
          );
        })}
      </ul>
      <div className="mt-3 grid max-w-prose gap-2 text-muted-foreground">
        <p>{t('system.allowance_resets', { time: reset })}</p>
        <p>{t(o.paused ? 'system.optional_off' : 'system.optional_on', { n: o.optionalJobs, at: Math.round(o.pausesAt * 100) })}</p>
        <p>{t('system.cpu_hint')}</p>
      </div>
      <h3 className="mt-6 mb-2">{t('system.days')}</h3>
      <Table
        caption={t('system.days')}
        className="[&_td]:py-2"
        head={[
          { key: 'day', label: t('system.day') },
          { key: 'requests', label: t('system.limit.requests'), align: 'right' },
          { key: 'read', label: t('system.limit.read'), align: 'right' },
          { key: 'written', label: t('system.limit.written'), align: 'right' },
          { key: 'scheduled', label: t('system.scheduled'), align: 'right' },
          { key: 'errors', label: t('system.errors'), align: 'right' },
          { key: 'conflicts', label: t('system.conflicts'), align: 'right' },
          { key: 'throttled', label: t('system.throttled'), align: 'right' },
        ]}
      >
        {o.days.map((d) => (
          <tr key={d.day}>
            <th scope="row" className="font-normal whitespace-nowrap">
              {localDate(d.day)}
            </th>
            {(['requests', 'read', 'written', 'scheduled', 'errors', 'conflicts', 'throttled'] as const).map((k) => (
              <td key={k} className="text-right">
                {number(d[k])}
              </td>
            ))}
          </tr>
        ))}
      </Table>
      <p className="mt-2 text-sm text-muted-foreground">{t('system.day_utc')}</p>
    </Section>
  );
}

function Checks({ operations: o }: { operations: Operations }) {
  const { t, number } = useI18n();
  const { when } = useWords();
  const rows: { key: string; label: string; n: number; since?: number | null; to?: string }[] = [
    { key: 'late', label: t('system.check.late'), ...o.lateMoney, to: '/team/deposits' },
    { key: 'unverified', label: t('system.check.unverified'), ...o.unverified, to: '/team/till' },
    { key: 'bills', label: t('system.check.bills'), n: o.gaps.bills, to: '/team/ledger' },
    { key: 'payments', label: t('system.check.payments'), n: o.gaps.payments, to: '/team/ledger' },
    { key: 'journals', label: t('system.check.journals'), n: o.gaps.journals, to: '/team/ledger' },
    { key: 'statements', label: t('system.check.statements'), n: o.gaps.statements, to: '/team/settlements' },
    { key: 'holds', label: t('system.check.holds'), ...o.holds },
  ];
  return (
    <Section title={t('system.checks')} hint={t('system.checks_hint', { n: number(1000) })}>
      <ul className="divide-y divide-border border-y border-border">
        {rows.map((r) => (
          <li key={r.key} className="flex min-h-12 items-center justify-between gap-4 py-2">
            <span>
              {r.n > 0 && r.to ? (
                <Link className="font-bold underline underline-offset-4" to={r.to}>
                  {r.label}
                </Link>
              ) : (
                r.label
              )}
              {r.n > 0 && r.since && <span className="block text-sm text-muted-foreground">{when(r.since)}</span>}
            </span>
            {r.n > 0 ? <Badge tone="attention">{number(r.n)}</Badge> : <span className="tabular text-muted-foreground">0</span>}
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Find() {
  const { t } = useI18n();
  const [code, setCode] = useState('');
  const [asked, setAsked] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setAsked(code.trim());
  };
  return (
    <Section title={t('system.find')} hint={t('system.find_hint')}>
      <form onSubmit={submit} className="flex max-w-xl flex-wrap items-end gap-3">
        <Field label={t('system.find_label')} className="min-w-0 flex-1 basis-56">
          <Input
            required
            pattern="[A-Za-z0-9_\-]{3,80}"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={code}
            onChange={(e) => setCode(e.target.value.trim())}
          />
        </Field>
        <Button type="submit" variant="outline">
          {t('system.find_action')}
        </Button>
      </form>
      {asked ? <TraceResult requestId={asked} /> : null}
    </Section>
  );
}
