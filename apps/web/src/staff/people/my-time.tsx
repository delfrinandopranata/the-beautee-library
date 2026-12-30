import { useQuery } from '@tanstack/react-query';
import { toLocal } from '@tbl/domain';
import { type FormEvent, useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { Button, Card, Confirm, Empty, Loaded, Sheet } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { List, Row, Section } from '../stock/parts.tsx';
import { LeaveFields, type Span, wrongSpan } from './absence.tsx';
import { Covers } from './covers.tsx';
import { MyRoster } from './my-roster.tsx';
import { useHours } from './parts.tsx';
import { type ClockEntry, type ClockKind, CorrectionForm, DecisionBadge, EntryText, type LeaveKind, type LeaveState } from './time-parts.tsx';

interface Leave {
  id: string;
  kind: LeaveKind;
  dateFrom: string;
  dateTo: string;
  days: number;
  state: LeaveState;
}
export type MyTime =
  | { onTeamList: false }
  | {
      onTeamList: true;
      today: string;
      last: { kind: ClockKind; at: number } | null;
      next: ClockKind[];
      entries: ClockEntry[];
      days: { date: string; worked: number; breaks: number; open: boolean }[];
      requests: { id: string; eventId: string | null; action: 'add' | 'change' | 'remove'; kind: ClockKind; at: number; reason: string; state: LeaveState }[];
      leave: Leave[];
      balance: { year: number; allowance: number | null; taken: number; waiting: number };
    };
type Mine = Extract<MyTime, { onTeamList: true }>;

export default function MyTimePage() {
  const { t } = useI18n();
  const branch = useBranch();
  const query = useQuery({ queryKey: ['my-time', branch.id], queryFn: () => get<MyTime>(`/v1/branches/${branch.id}/my-time`) });
  return (
    <div className="max-w-3xl">
      <PageHeader title={t('people.my_time')} description={t('people.my_time_hint')} />
      <Loaded query={query}>{(d) => (d.onTeamList ? <View d={d} /> : <Empty title={t('people.not_on_list')}>{t('error.not_on_team_list')}</Empty>)}</Loaded>
    </div>
  );
}

function View({ d }: { d: Mine }) {
  const { t, date, time, localDate } = useI18n();
  const { hours } = useHours();
  const branch = useBranch();
  const [correct, setCorrect] = useState<ClockEntry | 'new' | null>(null);
  const [asking, setAsking] = useState(false);
  const [cancel, setCancel] = useState<Leave | null>(null);
  const clock = useAction({ refresh: [['my-time']], success: 'people.clock_saved' });
  const cancelling = useAction({ refresh: [['my-time']], onDone: () => setCancel(null) });
  const now = d.last && d.last.kind !== 'out' ? d.last : null;
  const days = [...new Set(d.entries.filter((e) => !e.corrects).map((e) => toLocal(e.at, branch.timeZone).date))];
  const left = d.balance.allowance === null ? null : d.balance.allowance - d.balance.taken;
  return (
    <>
      <Card className="mb-8">
        <p className="mb-4 font-serif text-2xl font-bold">
          {now
            ? t(now.kind === 'break_start' ? 'people.on_break_since' : 'people.at_work_since', {
                time: time(now.at, branch.timeZone),
                date: date(now.at, branch.timeZone, 'short'),
              })
            : t('people.not_at_work')}
        </p>
        <div className="grid gap-3 sm:grid-flow-col sm:auto-cols-fr">
          {d.next.map((k, i) => (
            <Button
              key={k}
              size="lg"
              variant={i === 0 && d.next.length === 1 ? 'default' : k === 'out' ? 'default' : 'outline'}
              busy={clock.busy}
              onClick={() => clock.run({ path: `/v1/branches/${branch.id}/clock`, body: { kind: k } })}
            >
              {t(`people.clock_do.${k}`)}
            </Button>
          ))}
        </div>
      </Card>
      <Covers />
      <MyRoster />
      <Section
        title={t('people.last_two_weeks')}
        action={
          <Button variant="outline" onClick={() => setCorrect('new')}>
            {t('people.add_entry')}
          </Button>
        }
      >
        {days.length === 0 ? (
          <p className="text-muted-foreground">{t('people.no_entries')}</p>
        ) : (
          <List label={t('people.last_two_weeks')}>
            {days.map((day) => {
              const sum = d.days.find((x) => x.date === day);
              return (
                <Row
                  key={day}
                  title={localDate(day)}
                  end={sum && <span className="font-bold">{sum.open ? t(day === d.today ? 'people.still_working' : 'people.no_clock_out') : hours(sum.worked)}</span>}
                >
                  <ul className="mt-2 grid gap-1">
                    {d.entries
                      .filter((e) => !e.corrects && toLocal(e.at, branch.timeZone).date === day)
                      .reverse()
                      .map((e) => {
                        const waiting = d.requests.some((r) => r.eventId === e.id && r.state === 'requested');
                        const fixed = d.entries.some((x) => x.corrects === e.id);
                        return (
                          <li key={e.id} className="flex flex-wrap items-center justify-between gap-2">
                            <EntryText entry={e} all={d.entries} />
                            {waiting ? (
                              <DecisionBadge state="requested" />
                            ) : (
                              !fixed && (
                                <Button
                                  variant="ghost"
                                  onClick={() => setCorrect(e)}
                                  aria-label={t('people.correct_this', { entry: `${time(e.at, branch.timeZone)} ${t(`people.clock.${e.kind}`)}` })}
                                >
                                  {t('people.correct')}
                                </Button>
                              )
                            )}
                          </li>
                        );
                      })}
                  </ul>
                </Row>
              );
            })}
          </List>
        )}
        {d.requests.some((r) => r.state !== 'approved') && (
          <div className="mt-5">
            <h3 className="mb-2">{t('people.my_corrections')}</h3>
            <List>
              {d.requests
                .filter((r) => r.state !== 'approved')
                .map((r) => (
                  <Row
                    key={r.id}
                    title={t(`people.request.${r.action}`, { kind: t(`people.clock.${r.kind}`), date: date(r.at, branch.timeZone, 'short'), time: time(r.at, branch.timeZone) })}
                    detail={r.reason}
                    end={<DecisionBadge state={r.state} />}
                  />
                ))}
            </List>
          </div>
        )}
      </Section>
      <Section
        title={t('people.leave')}
        hint={
          left === null
            ? t('people.no_allowance', { year: d.balance.year })
            : t('people.leave_left', { left, allowance: d.balance.allowance ?? 0, year: d.balance.year }) +
              (d.balance.waiting ? ` ${t('people.leave_waiting', { n: d.balance.waiting })}` : '')
        }
        action={<Button onClick={() => setAsking(true)}>{t('people.ask_leave')}</Button>}
      >
        {d.leave.length === 0 ? (
          <p className="text-muted-foreground">{t('people.no_leave')}</p>
        ) : (
          <List label={t('people.leave')}>
            {d.leave.map((l) => (
              <Row
                key={l.id}
                title={l.dateFrom === l.dateTo ? localDate(l.dateFrom) : t('people.week_range', { from: localDate(l.dateFrom), to: localDate(l.dateTo) })}
                detail={t('people.leave_detail', { kind: t(`people.leave.${l.kind}`), n: l.days })}
                end={
                  <>
                    <DecisionBadge state={l.state} />
                    {(l.state === 'requested' || (l.state === 'approved' && l.dateFrom > d.today)) && (
                      <Button variant="outline" onClick={() => setCancel(l)}>
                        {t('people.cancel_leave')}
                      </Button>
                    )}
                  </>
                }
              />
            ))}
          </List>
        )}
      </Section>
      {correct && <CorrectionForm {...(correct === 'new' ? {} : { entry: correct })} onClose={() => setCorrect(null)} />}
      {asking && <AskLeave onClose={() => setAsking(false)} />}
      <Confirm
        open={cancel !== null}
        onOpenChange={() => setCancel(null)}
        title={t('people.cancel_leave')}
        body={t('people.cancel_leave_hint')}
        action={t('people.cancel_leave')}
        busy={cancelling.busy}
        onConfirm={() => cancel && cancelling.run({ path: `/v1/branches/${branch.id}/leave/${cancel.id}/cancel` })}
      />
    </>
  );
}

function AskLeave({ onClose }: { onClose(): void }) {
  const { t } = useI18n();
  const branch = useBranch();
  const [span, setSpan] = useState<Span>({ kind: 'annual', from: '', to: '' });
  const save = useAction({ refresh: [['my-time']], success: 'people.leave_sent', onDone: onClose });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!wrongSpan(span)) save.run({ path: `/v1/branches/${branch.id}/leave`, body: { ...span, to: span.to || span.from } });
  };
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('people.ask_leave')}
      description={t('people.ask_leave_hint')}
      footer={
        <Button type="submit" form="leave" busy={save.busy}>
          {t('people.ask_leave')}
        </Button>
      }
    >
      <form id="leave" onSubmit={submit} className="grid gap-5">
        <LeaveFields value={span} onValue={setSpan} />
      </form>
    </Sheet>
  );
}
