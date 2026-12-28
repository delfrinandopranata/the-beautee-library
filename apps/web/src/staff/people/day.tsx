import { useQuery } from '@tanstack/react-query';
import { addDays } from '@tbl/domain';
import { Check, ChevronLeft, ChevronRight, CircleAlert, Printer } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { SmallForm } from '@/components/form-sheet';
import { Button, Field, Input, Loaded, Note, TabPanel, Tabs, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { dateOr } from '@/lib/dates';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useUnsaved } from '@/lib/unsaved';
import { useAction } from '@/lib/use-action';
import { Section, useToday } from '../stock/parts.tsx';

type Opening = 'handover' | 'old_drawer' | 'resets' | 'equipment' | 'safety_checks' | 'visits_to_decide' | 'staffing';
type Closing = 'drawer' | 'variance' | 'in_service' | 'not_arrived' | 'invoices' | 'payments' | 'resets' | 'clocked_in' | 'tomorrow';
type Key = Opening | Closing;
interface CheckView {
  key: Key;
  count: number;
  /** `sale` is the bill that a payment is for, empty for a deposit. */
  items: { id: string; label: string; sale?: string }[];
}
interface Log {
  id: string;
  date: string;
  exceptions: { key: Key; count: number; reason: string }[];
  handover: string;
  at: number;
  signedBy: string | null;
  acknowledgedAt: number | null;
  acknowledgedBy: string | null;
}
interface Day {
  date: string;
  today: string;
  signable: boolean;
  opening: { checks: CheckView[]; log: Log | null };
  closing: { checks: CheckView[]; log: Log | null };
  previous: Log | null;
  team: { id: string; name: string; starts: number; ends: number }[];
  visits: { booked: number; completed: number; cancelled: number; noShow: number };
  tomorrow: { booked: number; first: number | null };
}

/** Labels that hold a date need reading in words. Payment methods are named instead of shown raw. */
const DATED: readonly Key[] = ['handover', 'old_drawer', 'drawer', 'variance'];
const VISITS: readonly Key[] = ['visits_to_decide', 'in_service', 'not_arrived', 'tomorrow'];
/** Where an open item is put right, and what someone needs to go there. */
const PLACES: Partial<Record<Key, readonly [path: (id: string) => string, permission: string]>> = {
  resets: [(id) => `/team/equipment/${id}`, 'resets.work'],
  equipment: [(id) => `/team/equipment/${id}`, 'resets.work'],
  safety_checks: [(id) => `/team/equipment/${id}`, 'resets.work'],
  old_drawer: [() => '/team/drawer', 'drawer.operate'],
  drawer: [() => '/team/drawer', 'drawer.operate'],
  variance: [(id) => `/team/drawer/${id}`, 'drawer.operate'],
  invoices: [(id) => `/team/till/${id}`, 'pos.sell'],
  payments: [(id) => (id ? `/team/till/${id}` : '/team/deposits'), 'pos.sell'],
  clocked_in: [() => '/team/attendance', 'time.manage'],
};

export default function DayPage() {
  const { date } = useParams();
  const today = useToday();
  const { t, localDate } = useI18n();
  const branch = useBranch();
  const day = dateOr(date, today);
  const query = useQuery({ queryKey: ['day', branch.id, day], queryFn: () => get<Day>(`/v1/branches/${branch.id}/day/${day}`), refetchOnWindowFocus: true });
  return (
    <div className="max-w-3xl">
      <PageHeader
        title={t('ops.day')}
        description={t('ops.day_of', { outlet: branch.name, date: localDate(day, 'full') })}
        actions={
          <div className="no-print flex flex-wrap gap-2">
            <Button variant="outline" size="icon" asChild>
              <Link to={`/team/open-close/${addDays(day, -1)}`} aria-label={t('ops.day_before')}>
                <ChevronLeft aria-hidden />
              </Link>
            </Button>
            {day < today && (
              <Button variant="outline" size="icon" asChild>
                <Link to={`/team/open-close/${addDays(day, 1)}`} aria-label={t('ops.day_after')}>
                  <ChevronRight aria-hidden />
                </Link>
              </Button>
            )}
            <Button variant="outline" onClick={() => print()}>
              <Printer aria-hidden /> {t('ops.print')}
            </Button>
          </div>
        }
      />
      <Loaded query={query}>{(d) => <View key={d.date} d={d} />}</Loaded>
    </div>
  );
}

function View({ d }: { d: Day }) {
  const { t } = useI18n();
  const { can } = useSession();
  const [tab, setTab] = useState<'opening' | 'closing'>(d.opening.log || d.date < d.today ? 'closing' : 'opening');
  return (
    <>
      <div className="no-print">
        {d.previous && <Previous log={d.previous} />}
        <Tabs
          label={t('ops.day')}
          value={tab}
          onValue={(v) => setTab(v === 'closing' ? 'closing' : 'opening')}
          tabs={[
            { value: 'opening', label: t('ops.opening') },
            { value: 'closing', label: t('ops.closing') },
          ]}
        >
          <TabPanel value="opening">
            <Checks kind="opening" d={d} may={can('day.run')} />
          </TabPanel>
          <TabPanel value="closing" keep>
            <Checks kind="closing" d={d} may={can('day.close')} />
          </TabPanel>
        </Tabs>
      </div>
      <Handover d={d} />
    </>
  );
}

/** What the last person to close wants this shift to know. */
function Previous({ log }: { log: Log }) {
  const { t, localDate, date, time } = useI18n();
  const branch = useBranch();
  const read = useAction({ refresh: [['day', branch.id]] });
  const unread = log.acknowledgedAt === null;
  const nothing = !log.handover && log.exceptions.length === 0;
  return (
    <Section title={t('ops.from_last', { date: localDate(log.date, 'full') })}>
      <div className="rounded-xl border border-border bg-card p-5">
        {log.handover && <p className="mb-3 whitespace-pre-line">{log.handover}</p>}
        <Exceptions list={log.exceptions} />
        {nothing && <p>{t('ops.nothing_noted')}</p>}
        <p className="mt-3 text-sm text-muted-foreground">
          {t('ops.signed_by', { name: log.signedBy ?? '', date: date(log.at, branch.timeZone), time: time(log.at, branch.timeZone) })}
          {!unread && (
            <span className="block">
              {t('ops.read_by', { name: log.acknowledgedBy ?? '', date: date(log.acknowledgedAt ?? 0, branch.timeZone), time: time(log.acknowledgedAt ?? 0, branch.timeZone) })}
            </span>
          )}
        </p>
        {unread && (
          <Button className="mt-4" busy={read.busy} onClick={() => read.run({ path: `/v1/branches/${branch.id}/handovers/${log.id}/read` })}>
            {t('ops.mark_read')}
          </Button>
        )}
      </div>
    </Section>
  );
}

function Exceptions({ list }: { list: Log['exceptions'] }) {
  const { t } = useI18n();
  if (list.length === 0) return null;
  return (
    <ul className="grid gap-2">
      {list.map((e) => (
        <li key={e.key}>
          <strong>{t(`ops.check_open.${e.key}`, { n: e.count })}</strong>
          <span className="block">{e.reason}</span>
        </li>
      ))}
    </ul>
  );
}

function Checks({ kind, d, may }: { kind: 'opening' | 'closing'; d: Day; may: boolean }) {
  const { t, date, time } = useI18n();
  const branch = useBranch();
  const { checks, log } = d[kind];
  const [reasons, setReasons] = useState<Partial<Record<Key, string>>>({});
  const [handover, setHandover] = useState('');
  const sign = useAction({ refresh: [['day', branch.id]], success: kind === 'opening' ? 'ops.opened' : 'ops.closed' });
  useUnsaved(!log && (handover.trim() !== '' || Object.values(reasons).some((r) => r.trim() !== '')));
  if (log)
    return (
      <Note tone="success" title={t(kind === 'opening' ? 'ops.opened' : 'ops.closed')} className="mb-8">
        {t('ops.signed_by', { name: log.signedBy ?? '', date: date(log.at, branch.timeZone), time: time(log.at, branch.timeZone) })}
      </Note>
    );
  if (!d.signable) return <Note className="mb-8">{t('ops.not_signed')}</Note>;
  const open = checks.filter((c) => c.count > 0);
  // Reading the handover takes one tap above, so it is never explained away here.
  const unread = open.some((c) => c.key === 'handover');
  const missing = open.filter((c) => !reasons[c.key]?.trim());
  return (
    <SmallForm
      className="mb-8"
      onSave={() =>
        sign.run({
          path: `/v1/branches/${branch.id}/day/${d.date}/sign`,
          body: { kind, handover, exceptions: open.map((c) => ({ key: c.key, reason: reasons[c.key] ?? '' })) },
        })
      }
    >
      <ul className="mb-6 divide-y divide-border rounded-xl border border-border bg-card">
        {checks.map((c) => (
          <li key={c.key} className="px-4 py-3">
            <div className="flex items-start gap-3">
              {c.count ? <CircleAlert className="mt-0.5 size-5 shrink-0 text-attention" aria-hidden /> : <Check className="mt-0.5 size-5 shrink-0 text-success" aria-hidden />}
              <div className="min-w-0 flex-1">
                <p className={c.count ? 'font-bold' : ''}>{c.count ? t(`ops.check_open.${c.key}`, { n: c.count }) : t(`ops.check_done.${c.key}`)}</p>
                <Items c={c} />
                {c.count > 0 && c.key !== 'handover' && may && (
                  <Field label={t('ops.why_go_on')} className="mt-3" needed={!reasons[c.key]?.trim() && t('common.wrong.missing')}>
                    <Input maxLength={300} value={reasons[c.key] ?? ''} onChange={(e) => setReasons({ ...reasons, [c.key]: e.target.value })} />
                  </Field>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>
      {!may ? (
        <Note>{t('ops.manager_closes')}</Note>
      ) : (
        <div className="grid gap-5">
          {kind === 'closing' && (
            <Field label={t('ops.handover')} optional hint={t('ops.handover_hint')}>
              <Textarea rows={5} maxLength={2000} value={handover} onChange={(e) => setHandover(e.target.value)} />
            </Field>
          )}
          {missing.length > 0 && <p role="status">{t(unread ? 'ops.read_first' : 'ops.explain_first', { n: missing.length })}</p>}
          <Button type="submit" size="lg" className="sm:justify-self-start" busy={sign.busy} disabled={unread}>
            {t(kind === 'opening' ? 'ops.sign_opening' : 'ops.sign_closing')}
          </Button>
        </div>
      )}
    </SmallForm>
  );
}

function Items({ c }: { c: CheckView }) {
  const { t, localDate } = useI18n();
  const { can } = useSession();
  const [path, permission] = PLACES[c.key] ?? [];
  if (c.items.length === 0 || c.key === 'handover') return null;
  const label = (i: { label: string }) =>
    DATED.includes(c.key) ? localDate(i.label) : c.key === 'payments' ? t('ops.payment_waiting') : c.key === 'invoices' && !i.label ? t('ops.draft_bill') : i.label;
  return (
    <ul className="flex flex-wrap gap-x-4 text-sm">
      {c.items.map((i) => (
        <li key={i.id} className="flex min-h-8 items-center">
          {VISITS.includes(c.key) ? (
            <Link className="underline underline-offset-4" to={`/team/calendar?visit=${i.id}`}>
              {t('ops.visit_code', { code: label(i) })}
            </Link>
          ) : path && permission && can(permission) ? (
            <Link className="underline underline-offset-4" to={path(i.sale ?? i.id)}>
              {label(i)}
            </Link>
          ) : (
            label(i)
          )}
        </li>
      ))}
      {c.count > c.items.length && <li className="flex min-h-8 items-center">{t('people.affected_more', { n: c.count - c.items.length })}</li>}
    </ul>
  );
}

/** The sheet of paper for the next shift. */
function Handover({ d }: { d: Day }) {
  const { t, time, localDate, date } = useI18n();
  const branch = useBranch();
  const log = d.closing.log;
  const hours = (p: { starts: number; ends: number }) =>
    p.ends - p.starts >= 86400 ? t('people.all_day').toLowerCase() : `${time(p.starts, branch.timeZone)}–${time(p.ends, branch.timeZone)}`;
  const line = (l: Log | null) => (l ? t('ops.signed_by', { name: l.signedBy ?? '', date: date(l.at, branch.timeZone), time: time(l.at, branch.timeZone) }) : t('ops.not_signed'));
  return (
    <section aria-labelledby="handover-title" className="border-t border-border pt-6">
      <h2 id="handover-title" className="mb-4">
        {t('ops.handover_of', { date: localDate(d.date, 'full') })}
      </h2>
      <dl className="grid gap-x-8 sm:grid-cols-[10rem_1fr] [&_dd]:mb-3">
        <dt className="text-muted-foreground">{t('ops.opening')}</dt>
        <dd>{line(d.opening.log)}</dd>
        <dt className="text-muted-foreground">{t('ops.closing')}</dt>
        <dd>{line(log)}</dd>
        <dt className="text-muted-foreground">{t('ops.visits')}</dt>
        <dd>{t('ops.visits_line', { booked: d.visits.booked, completed: d.visits.completed, cancelled: d.visits.cancelled, noShow: d.visits.noShow })}</dd>
        <dt className="text-muted-foreground">{t('ops.team_today')}</dt>
        <dd>{d.team.length ? d.team.map((p) => `${p.name} ${hours(p)}`).join(', ') : t('common.none')}</dd>
        {log && log.exceptions.length > 0 && (
          <>
            <dt className="text-muted-foreground">{t('ops.left_open')}</dt>
            <dd>
              <Exceptions list={log.exceptions} />
            </dd>
          </>
        )}
        {log?.handover && (
          <>
            <dt className="text-muted-foreground">{t('ops.handover')}</dt>
            <dd className="whitespace-pre-line">{log.handover}</dd>
          </>
        )}
        <dt className="text-muted-foreground">{t('ops.next_day')}</dt>
        <dd>
          {d.tomorrow.booked
            ? t('ops.next_day_line', { n: d.tomorrow.booked, time: d.tomorrow.first === null ? '' : time(d.tomorrow.first, branch.timeZone) })
            : t('ops.next_day_none')}
        </dd>
      </dl>
    </section>
  );
}
