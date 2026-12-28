import { useQuery } from '@tanstack/react-query';
import { addDays } from '@tbl/domain';
import { CircleCheck, Download, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Checkbox, Confirm, Empty, Field, Input, Loaded, Note, Sheet } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { useRange } from '../range.ts';
import { List, NumberInput, Row, Section, useToday } from '../stock/parts.tsx';
import { RecordAbsence } from './absence.tsx';
import { type Affected, AffectedVisits, monday, useHours } from './parts.tsx';
import { type ClockEntry, type ClockKind, CorrectionForm, DecisionBadge, EntryText, type LeaveKind, type LeaveState } from './time-parts.tsx';

interface Sheets {
  id: string;
  name: string;
  self: boolean;
  allowance: number | null;
  taken: number;
  days: { date: string; worked: number; breaks: number; open: boolean; planned: number; overtime: number }[];
  worked: number;
  breaks: number;
  overtime: number;
  open: boolean;
  approved: { id: string; dateFrom: string; dateTo: string; worked: number; overtime: number; overtimeApproved: number; approvedBy: string | null }[];
}
interface ClockRequest {
  id: string;
  action: 'add' | 'change' | 'remove';
  kind: ClockKind;
  at: number;
  originalAt: number | null;
  reason: string;
  name: string;
  self: boolean;
}
interface LeaveRequest {
  id: string;
  kind: LeaveKind;
  dateFrom: string;
  dateTo: string;
  days: number;
  state: LeaveState;
  name: string;
  self: boolean;
}
interface Attendance {
  year: number;
  people: Sheets[];
  requests: ClockRequest[];
  leave: LeaveRequest[];
}

export default function AttendancePage() {
  const { t, date, time, localDate } = useI18n();
  const { hours } = useHours();
  const branch = useBranch();
  const today = useToday();
  // Last week, since that is the one to approve.
  const [{ from, to }, setRange] = useRange(addDays(monday(today), -1), (end) => monday(end));
  const change = (next: { from?: string; to?: string }) => {
    const r = { from: next.from ?? from, to: next.to ?? to };
    // A cleared field keeps the date it had.
    if (r.from && r.to) setRange(r.from > r.to ? { from: r.from, to: r.from } : r);
  };
  const [person, setPerson] = useState<string | null>(null);
  const [leave, setLeave] = useState<LeaveRequest | null>(null);
  const [absent, setAbsent] = useState(false);
  const [affected, setAffected] = useState<Affected[]>([]);
  const query = useQuery({
    queryKey: ['attendance', branch.id, from, to],
    queryFn: () => get<Attendance>(`/v1/branches/${branch.id}/attendance?from=${from}&to=${to}`),
    // The dates stand among the results, so those stay while other dates load, but not those of another outlet.
    placeholderData: (d, before) => (before?.queryKey[1] === branch.id ? d : undefined),
  });
  const decide = useAction({ refresh: [['attendance']] });
  const others = (query.data?.people ?? []).filter((p) => !p.self);
  const answer = (r: ClockRequest, approve: boolean) => decide.run({ path: `/v1/branches/${branch.id}/clock/requests/${r.id}/decide`, body: { approve } });
  return (
    <>
      <PageHeader
        title={t('people.attendance')}
        description={t('people.attendance_hint')}
        actions={
          others.length > 0 && (
            <Button variant="outline" onClick={() => setAbsent(true)}>
              {t('people.record_absence')}
            </Button>
          )
        }
      />
      <AffectedVisits visits={affected} onClose={() => setAffected([])} />
      <Loaded query={query}>
        {(d) => {
          const asked = d.leave.filter((l) => l.state === 'requested');
          const coming = d.leave.filter((l) => l.state === 'approved');
          const open = d.people.find((p) => p.id === person);
          const approved = (p: Sheets) => p.approved.some((a) => a.dateFrom <= from && a.dateTo >= to);
          const toCheck = (p: Sheets) => p.days.length > 0 && !approved(p);
          // Who still has to be checked comes first, then who is done, then who did not work.
          const rank = (p: Sheets) => (toCheck(p) ? 0 : p.days.length > 0 || approved(p) ? 1 : 2);
          const people = [...d.people].sort((a, b) => rank(a) - rank(b));
          const left = people.filter(toCheck).length;
          const span = (l: LeaveRequest) => (l.dateFrom === l.dateTo ? localDate(l.dateFrom) : t('people.week_range', { from: localDate(l.dateFrom), to: localDate(l.dateTo) }));
          return (
            <>
              {(d.requests.length > 0 || asked.length > 0) && (
                <Section title={t('people.waiting_for_you')}>
                  <List>
                    {asked.map((l) => (
                      <Row
                        key={l.id}
                        title={t('people.wants_leave', { name: l.name, span: span(l) })}
                        detail={t('people.leave_detail', { kind: t(`people.leave.${l.kind}`), n: l.days })}
                        end={l.self ? <Badge>{t('people.other_decides')}</Badge> : <Button onClick={() => setLeave(l)}>{t('people.answer')}</Button>}
                      />
                    ))}
                    {d.requests.map((r) => (
                      <Row
                        key={r.id}
                        title={r.name}
                        detail={
                          <>
                            <span className="block text-foreground">
                              {t(`people.request.${r.action}`, {
                                kind: t(`people.clock.${r.kind}`),
                                date: date(r.at, branch.timeZone, 'short'),
                                time: time(r.at, branch.timeZone),
                              })}
                            </span>
                            {r.action === 'change' && r.originalAt !== null && <span className="block">{t('people.was_time', { time: time(r.originalAt, branch.timeZone) })}</span>}
                            {r.reason}
                          </>
                        }
                        end={
                          r.self ? (
                            <Badge>{t('people.other_decides')}</Badge>
                          ) : (
                            <>
                              <Button variant="outline" busy={decide.busy} onClick={() => answer(r, false)}>
                                {t('people.decline')}
                              </Button>
                              <Button busy={decide.busy} onClick={() => answer(r, true)}>
                                {t('people.accept')}
                              </Button>
                            </>
                          )
                        }
                      />
                    ))}
                  </List>
                </Section>
              )}
              <Section title={t('people.timesheets')} hint={t('people.timesheets_hint')}>
                <div className="mb-4 flex flex-wrap items-end gap-4">
                  <Field label={t('people.from')}>
                    <Input type="date" value={from} onChange={(e) => change({ from: e.target.value })} />
                  </Field>
                  <Field label={t('people.to')}>
                    <Input type="date" value={to} min={from} max={addDays(from, 31)} onChange={(e) => change({ to: e.target.value })} />
                  </Field>
                  <Button variant="outline" asChild>
                    <a href={`/v1/branches/${branch.id}/timesheets/export?from=${from}&to=${to}`} download>
                      <Download aria-hidden /> {t('people.export')}
                    </a>
                  </Button>
                </div>
                <div aria-busy={query.isPlaceholderData || undefined} className={query.isPlaceholderData ? 'opacity-60' : ''}>
                  {d.people.length === 0 ? (
                    <Empty
                      title={t('people.empty')}
                      action={
                        <Button asChild variant="outline">
                          <Link to="/team/people">{t('people.title')}</Link>
                        </Button>
                      }
                    >
                      {t('people.empty_hint')}
                    </Empty>
                  ) : (
                    <>
                      {rank(people[0] as Sheets) < 2 && <p className="mb-3 font-bold">{left > 0 ? t('people.sheets_left', { n: left }) : t('people.sheets_done')}</p>}
                      <List label={t('people.timesheets')}>
                        {people.map((p) => {
                          const done = approved(p);
                          return (
                            <li key={p.id}>
                              <button
                                type="button"
                                disabled={query.isPlaceholderData}
                                onClick={() => setPerson(p.id)}
                                className="flex min-h-14 w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 text-left hover:bg-secondary"
                              >
                                <span className="min-w-0 flex-1 basis-44">
                                  <span className="block font-bold">{p.name}</span>
                                  <span className="block text-sm text-muted-foreground">
                                    {p.days.length === 0 ? t('people.no_hours') : t('people.hours_line', { hours: hours(p.worked), days: p.days.length })}
                                    {p.overtime > 0 && ` ${t('people.overtime_line', { hours: hours(p.overtime) })}`}
                                  </span>
                                </span>
                                <span className="flex flex-wrap gap-2">
                                  {p.open && (
                                    <Badge tone="attention" icon={TriangleAlert}>
                                      {t('people.no_clock_out')}
                                    </Badge>
                                  )}
                                  {done && (
                                    <Badge tone="success" icon={CircleCheck}>
                                      {t('people.approved')}
                                    </Badge>
                                  )}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </List>
                    </>
                  )}
                </div>
              </Section>
              {coming.length > 0 && (
                <Section title={t('people.leave_coming')}>
                  <List>
                    {coming.map((l) => (
                      <Row
                        key={l.id}
                        title={l.name}
                        detail={`${span(l)}, ${t('people.leave_detail', { kind: t(`people.leave.${l.kind}`), n: l.days })}`}
                        end={<CancelLeave l={l} />}
                      />
                    ))}
                  </List>
                </Section>
              )}
              {open && (
                <Timesheet
                  key={open.id}
                  p={open}
                  from={from}
                  to={to}
                  year={d.year}
                  next={people.find((p) => p.id !== open.id && toCheck(p) && !p.self && !p.open)?.id ?? null}
                  onNext={setPerson}
                  onClose={() => setPerson(null)}
                />
              )}
            </>
          );
        }}
      </Loaded>
      {absent && (
        <RecordAbsence
          people={others}
          onClose={() => setAbsent(false)}
          onDone={(v) => {
            setAbsent(false);
            setAffected(v);
          }}
        />
      )}
      {leave && (
        <AnswerLeave
          l={leave}
          onClose={() => setLeave(null)}
          onDone={(v) => {
            setLeave(null);
            setAffected(v);
          }}
        />
      )}
    </>
  );
}

function CancelLeave({ l }: { l: LeaveRequest }) {
  const { t } = useI18n();
  const branch = useBranch();
  const [sure, setSure] = useState(false);
  const cancel = useAction({ refresh: [['attendance'], ['roster'], ['reassign']], onDone: () => setSure(false) });
  return (
    <>
      <DecisionBadge state={l.state} />
      <Button variant="outline" aria-label={t('people.cancel_leave_of', { name: l.name })} onClick={() => setSure(true)}>
        {t('people.cancel_leave')}
      </Button>
      <Confirm
        open={sure}
        onOpenChange={setSure}
        title={t('people.cancel_leave_of', { name: l.name })}
        body={t(l.self ? 'people.cancel_leave_hint' : 'people.cancel_leave_other', { name: l.name })}
        action={t('people.cancel_leave')}
        busy={cancel.busy}
        onConfirm={() => cancel.run({ path: `/v1/branches/${branch.id}/leave/${l.id}/cancel` })}
      />
    </>
  );
}

interface Weigh {
  visits: Affected[];
  away: { id: string; name: string; dateFrom: string; dateTo: string; state: 'requested' | 'approved' }[];
  balance: { year: number; allowance: number | null; left: number | null } | null;
}

/** What is left of the year's leave once this is approved. */
function LeaveLeft({ of }: { of: NonNullable<Weigh['balance']> }) {
  const { t } = useI18n();
  if (of.left === null || of.allowance === null) return <p className="mb-4 text-muted-foreground">{t('people.leave_unset', { year: of.year })}</p>;
  if (of.left < 0)
    return (
      <Note tone="attention" className="mb-4">
        {t('people.leave_over', { n: -of.left, allowance: of.allowance, year: of.year })}
      </Note>
    );
  return <p className="mb-4 text-muted-foreground">{t('people.leave_after', { left: of.left, allowance: of.allowance, year: of.year })}</p>;
}

function AnswerLeave({ l, onClose, onDone }: { l: LeaveRequest; onClose(): void; onDone(v: Affected[]): void }) {
  const { t, localDate } = useI18n();
  const branch = useBranch();
  const path = `/v1/branches/${branch.id}/leave/${l.id}`;
  const query = useQuery({ queryKey: ['attendance', branch.id, 'leave', l.id], queryFn: () => get<Weigh>(`${path}/affected`) });
  const save = useAction<{ affected: Affected[] }>({ refresh: [['attendance'], ['roster'], ['reassign']], onDone: (r) => onDone(r.affected) });
  const decide = (approve: boolean) => save.run({ path: `${path}/decide`, body: { approve } });
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('people.leave_of', { name: l.name })}
      description={l.dateFrom === l.dateTo ? localDate(l.dateFrom, 'full') : t('people.week_range', { from: localDate(l.dateFrom, 'full'), to: localDate(l.dateTo, 'full') })}
      footer={
        <>
          <Button variant="outline" busy={save.busy} onClick={() => decide(false)}>
            {t('people.decline')}
          </Button>
          <Button busy={save.busy} disabled={!query.data} onClick={() => decide(true)}>
            {t('people.approve_leave')}
          </Button>
        </>
      }
    >
      <p className="mb-4">{t('people.leave_detail', { kind: t(`people.leave.${l.kind}`), n: l.days })}</p>
      <Loaded query={query} rows={2}>
        {({ visits, away, balance }) => (
          <>
            {balance && <LeaveLeft of={balance} />}
            {visits.length === 0 ? (
              <Note tone="success" className="mb-6">
                {t('people.leave_no_visits')}
              </Note>
            ) : (
              <>
                <p className="mb-3 text-muted-foreground">{t('people.leave_visits_hint')}</p>
                <AffectedVisits visits={visits} to={null} />
              </>
            )}
            <h3 className="mb-2">{t('people.also_away')}</h3>
            {away.length === 0 ? (
              <p className="text-muted-foreground">{t('people.also_away_none')}</p>
            ) : (
              <List label={t('people.also_away')}>
                {away.map((a) => (
                  <Row
                    key={a.id}
                    title={a.name}
                    detail={a.dateFrom === a.dateTo ? localDate(a.dateFrom) : t('people.week_range', { from: localDate(a.dateFrom), to: localDate(a.dateTo) })}
                    end={<DecisionBadge state={a.state} />}
                  />
                ))}
              </List>
            )}
          </>
        )}
      </Loaded>
    </Sheet>
  );
}

interface TimesheetProps {
  p: Sheets;
  from: string;
  to: string;
  year: number;
  /** Who else has hours that can be approved now. */
  next: string | null;
  onNext(id: string): void;
  onClose(): void;
}

function Timesheet({ p, from, to, year, next, onNext, onClose }: TimesheetProps) {
  const { t, localDate } = useI18n();
  const { hours } = useHours();
  const branch = useBranch();
  const today = useToday();
  const [overtime, setOvertime] = useState(false);
  const [days, setDays] = useState(p.allowance);
  const [correct, setCorrect] = useState<ClockEntry | 'new' | null>(null);
  const query = useQuery({
    queryKey: ['attendance', branch.id, 'entries', p.id, from, to],
    queryFn: () => get<{ entries: ClockEntry[] }>(`/v1/branches/${branch.id}/attendance/${p.id}/entries?from=${from}&to=${to}`),
  });
  const approve = useAction({ refresh: [['attendance']], success: 'people.sheet_approved' });
  const agree = (then: () => void) =>
    approve
      .runAsync({ path: `/v1/branches/${branch.id}/timesheets`, body: { staffId: p.id, from, to, overtime: p.overtime > 0 && overtime, expected: p.worked } })
      // The reason is already on the screen.
      .then(then, () => undefined);
  const allowance = useAction({ refresh: [['attendance']] });
  const taken = p.approved[0];
  const ready = !p.self && !p.open && !taken && p.days.length > 0 && to < today;
  if (correct) return <CorrectionForm {...(correct === 'new' ? { date: from } : { entry: correct })} person={p} onClose={() => setCorrect(null)} />;
  return (
    <Sheet
      open
      wide
      onOpenChange={onClose}
      title={p.name}
      description={t('people.week_range', { from: localDate(from), to: localDate(to) })}
      footer={
        !taken && (
          <>
            {ready && next && (
              <Button variant="outline" busy={approve.busy} onClick={() => agree(() => onNext(next))}>
                {t('people.approve_next')}
              </Button>
            )}
            <Button busy={approve.busy} disabled={!ready} onClick={() => agree(onClose)}>
              {t('people.approve_hours', { hours: hours(p.worked) })}
            </Button>
          </>
        )
      }
    >
      <div className="grid gap-6">
        {p.approved.map((a) => (
          <Note key={a.id} tone="success" title={t('people.approved_by', { name: a.approvedBy ?? '' })} action={!p.self && <Reopen id={a.id} name={p.name} />}>
            {t('people.approved_hours', { from: localDate(a.dateFrom), to: localDate(a.dateTo), hours: hours(a.worked) })}
          </Note>
        ))}
        {!taken && p.self && <Note>{t('people.own_sheet')}</Note>}
        {!taken && !p.self && p.open && <Note tone="attention">{t('error.missing_clock_out')}</Note>}
        {!taken && to >= today && <Note>{t('error.period_not_over')}</Note>}
        {p.days.length === 0 ? (
          <p className="text-muted-foreground">{t('people.no_hours')}</p>
        ) : (
          <List label={t('people.timesheets')}>
            {p.days.map((d) => (
              <Row
                key={d.date}
                title={localDate(d.date)}
                detail={
                  <>
                    {t('people.day_line', { planned: hours(d.planned), breaks: hours(d.breaks) })}
                    {d.overtime > 0 && <span className="block">{t('people.overtime_line', { hours: hours(d.overtime) })}</span>}
                  </>
                }
                end={<strong>{d.open ? t('people.no_clock_out') : hours(d.worked)}</strong>}
              />
            ))}
          </List>
        )}
        {ready && p.overtime > 0 && (
          <Checkbox
            label={t('people.approve_overtime', { hours: hours(p.overtime) })}
            hint={t('people.approve_overtime_hint')}
            checked={overtime}
            onCheckedChange={(v) => setOvertime(v === true)}
          />
        )}
        <section>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3>{t('people.entries')}</h3>
            {!taken && !p.self && (
              <Button variant="outline" onClick={() => setCorrect('new')}>
                {t('people.add_entry')}
              </Button>
            )}
          </div>
          <Loaded query={query} rows={2}>
            {({ entries }) => <Entries entries={entries} onCorrect={taken || p.self ? null : setCorrect} />}
          </Loaded>
        </section>
        {!p.self && (
          <section>
            <h3 className="mb-2">{t('people.allowance')}</h3>
            <div className="flex flex-wrap items-end gap-3">
              <Field label={t('people.days_in', { year })} hint={t('people.days_taken', { n: p.taken })}>
                <NumberInput value={days} onValue={setDays} />
              </Field>
              <Button
                variant="outline"
                busy={allowance.busy}
                disabled={days === null || days > 366 || days === p.allowance}
                onClick={() => allowance.run({ method: 'PUT', path: `/v1/branches/${branch.id}/team/${p.id}/leave-days`, body: { year, days } })}
              >
                {t('people.save_days')}
              </Button>
            </div>
          </section>
        )}
      </div>
    </Sheet>
  );
}

/** A mistake found after the approval can only be corrected once that is taken back. */
function Reopen({ id, name }: { id: string; name: string }) {
  const { t } = useI18n();
  const branch = useBranch();
  const [sure, setSure] = useState(false);
  const reopen = useAction({ refresh: [['attendance']], success: 'people.sheet_reopened', onDone: () => setSure(false) });
  return (
    <>
      <Button variant="outline" onClick={() => setSure(true)}>
        {t('people.reopen_sheet')}
      </Button>
      <Confirm
        open={sure}
        onOpenChange={setSure}
        title={t('people.reopen_title', { name })}
        body={t('people.reopen_hint')}
        action={t('people.reopen_sheet')}
        busy={reopen.busy}
        onConfirm={() => reopen.run({ path: `/v1/branches/${branch.id}/timesheets/${id}/reopen` })}
      />
    </>
  );
}

function Entries({ entries, onCorrect }: { entries: ClockEntry[]; onCorrect: ((e: ClockEntry) => void) | null }) {
  const { t, date, time } = useI18n();
  const branch = useBranch();
  const first = entries.filter((e) => !e.corrects);
  if (first.length === 0) return <p className="text-muted-foreground">{t('people.no_entries')}</p>;
  return (
    <ul className="divide-y divide-border border-y border-border">
      {first.map((e) => (
        <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
          <span className="flex min-w-0 gap-3">
            <span className="w-24 shrink-0 text-muted-foreground">{date(e.at, branch.timeZone)}</span>
            <EntryText entry={e} all={entries} />
          </span>
          {onCorrect && !entries.some((x) => x.corrects === e.id) && (
            <Button
              variant="ghost"
              onClick={() => onCorrect(e)}
              aria-label={t('people.correct_this', { entry: `${date(e.at, branch.timeZone)} ${time(e.at, branch.timeZone)} ${t(`people.clock.${e.kind}`)}` })}
            >
              {t('people.correct')}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}
