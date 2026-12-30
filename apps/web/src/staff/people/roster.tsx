import { useQuery } from '@tanstack/react-query';
import { addDays } from '@tbl/domain';
import { Printer, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { DayStrip } from '@/components/day-strip';
import { FormSheet } from '@/components/form-sheet';
import { Badge, Button, Choices, Empty, Field, Loaded, Note, Select, Sheet } from '@/components/ui';
import { get } from '@/lib/api';
import { cn } from '@/lib/cn';
import { dateOr } from '@/lib/dates';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { useToday } from '../stock/parts.tsx';
import { CoverDecisions } from './covers.tsx';
import { draft, EntriesEditor, type EntryDraft, usualShift } from './entries.tsx';
import { type Affected, AffectedVisits, clockText, type Entry, monday, useHours, WeekNav } from './parts.tsx';
import { RosterPaper } from './roster-paper.tsx';

interface Cell {
  date: string;
  changed: boolean;
  leave: 'requested' | 'approved' | null;
  elsewhere: boolean;
  /** They would rather be off. Only told to whoever plans the roster. */
  wish: boolean;
  entries: Entry[];
}
export interface RosterPerson {
  id: string;
  name: string;
  lastDay: string | null;
  /** Paid minutes of the week in this outlet. */
  planned: number;
  days: Cell[];
}
interface RosterDay {
  date: string;
  open: { starts: number; ends: number }[];
  cover: { starts: number; ends: number; people: number }[];
}
export interface Roster {
  dates: RosterDay[];
  people: RosterPerson[];
}

export default function RosterPage() {
  const { t } = useI18n();
  const { can } = useSession();
  const branch = useBranch();
  const today = useToday();
  // The week and the day stand in the address, so they are still there after a look at a visit.
  const [params, setParams] = useSearchParams();
  const from = monday(dateOr(params.get('week'), today));
  const picked = params.get('day');
  const show = (change: Record<string, string>) => setParams(change, { replace: true, preventScrollReset: true });
  const setFrom = (week: string) => show(week === monday(today) ? {} : { week });
  const setPicked = (day: string) => show({ week: from, day });
  const [edit, setEdit] = useState<{ person: RosterPerson; cell: Cell } | null>(null);
  const [copying, setCopying] = useState(false);
  const [affected, setAffected] = useState<Affected[]>([]);
  const query = useQuery({ queryKey: ['roster', branch.id, from], queryFn: () => get<Roster>(`/v1/branches/${branch.id}/roster?from=${from}`) });
  const manage = can('roster.manage');
  const done = (v: Affected[]) => {
    setEdit(null);
    setCopying(false);
    setAffected(v);
  };
  return (
    <>
      <PageHeader
        title={t('people.roster')}
        description={t('people.roster_hint')}
        actions={
          <>
            {query.data && query.data.people.length > 0 && (
              <Button variant="outline" onClick={() => print()}>
                <Printer aria-hidden /> {t('people.print_week')}
              </Button>
            )}
            {manage && (
              <Button variant="outline" onClick={() => setCopying(true)}>
                {t('people.copy_week')}
              </Button>
            )}
          </>
        }
      />
      <AffectedVisits visits={affected} onClose={() => setAffected([])} />
      {manage && <CoverDecisions onDone={setAffected} />}
      <WeekNav from={from} onFrom={setFrom} />
      <Loaded query={query}>
        {(d) => {
          if (d.people.length === 0)
            return (
              <Empty
                title={t('people.empty')}
                action={
                  <Button asChild>
                    <Link to="/team/people">{t('people.title')}</Link>
                  </Button>
                }
              >
                {t('people.empty_hint')}
              </Empty>
            );
          const day = picked && d.dates.some((x) => x.date === picked) ? picked : d.dates.some((x) => x.date === today) ? today : from;
          const open = (person: RosterPerson, cell: Cell) => manage && setEdit({ person, cell });
          return (
            <>
              <OnPhone d={d} day={day} onDay={setPicked} onEdit={manage ? open : null} />
              <OnDesk d={d} today={today} onEdit={manage ? open : null} />
              <RosterPaper d={d} from={from} asOf={Math.floor(query.dataUpdatedAt / 1000)} />
            </>
          );
        }}
      </Loaded>
      {edit && <DayForm {...edit} people={query.data?.people ?? []} onClose={() => setEdit(null)} onDone={done} />}
      {copying && <CopyWeek from={from} onClose={() => setCopying(false)} onDone={done} />}
    </>
  );
}

type EditCell = ((p: RosterPerson, c: Cell) => void) | null;

function OnPhone({ d, day, onDay, onEdit }: { d: Roster; day: string; onDay(v: string): void; onEdit: EditCell }) {
  const { t, localDate } = useI18n();
  const info = d.dates.find((x) => x.date === day);
  return (
    <div className="lg:hidden">
      <div className="mb-4">
        <DayStrip label={t('common.date')} days={d.dates.map((x) => x.date)} value={day} onValue={onDay} />
      </div>
      {info && <Cover day={info} className="mb-4" />}
      <ul className="divide-y divide-border rounded-xl border border-border bg-card">
        {d.people.map((p) => {
          const cell = p.days.find((x) => x.date === day);
          return cell ? (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3">
              <div>
                <Link to={`/team/people/${p.id}`} className="inline-flex min-h-11 min-w-11 items-center font-bold underline-offset-4 hover:underline">
                  {p.name}
                </Link>
                <CellText p={p} cell={cell} />
                <WeekHours p={p} />
              </div>
              {onEdit && (
                <Button variant="outline" aria-label={`${t('common.edit')}: ${p.name}, ${localDate(cell.date)}`} onClick={() => onEdit(p, cell)}>
                  {t('common.edit')}
                </Button>
              )}
            </li>
          ) : null;
        })}
      </ul>
    </div>
  );
}

function OnDesk({ d, today, onEdit }: { d: Roster; today: string; onEdit: EditCell }) {
  const { t, localDate } = useI18n();
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must be reachable by keyboard
    <section aria-label={t('people.roster')} tabIndex={0} className="hidden overflow-x-auto rounded-xl border border-border bg-card lg:block">
      <table className="w-full table-fixed border-collapse text-left">
        <caption className="sr-only">{t('people.roster')}</caption>
        <thead>
          <tr>
            <th scope="col" className="w-36 px-3 py-3 align-bottom max-xl:w-32 max-xl:px-2">
              {t('common.name')}
            </th>
            {d.dates.map((x) => (
              <th key={x.date} scope="col" className={cn('border-l border-border px-2 py-3 align-bottom max-xl:pr-0 max-xl:pl-1', x.date === today && 'bg-secondary')}>
                {localDate(x.date)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {d.people.map((p) => (
            <tr key={p.id} className="border-t border-border align-top">
              <th scope="row" className="px-3 py-1 max-xl:pr-0 max-xl:pl-2 max-xl:text-sm">
                <Link to={`/team/people/${p.id}`} className="inline-flex min-h-11 min-w-11 items-center underline-offset-4 [overflow-wrap:anywhere] hover:underline">
                  {p.name}
                </Link>
                <WeekHours p={p} />
              </th>
              {p.days.map((c) => (
                <td key={c.date} className={cn('border-l border-border p-0', c.date === today && 'bg-secondary')}>
                  {onEdit ? (
                    <button type="button" onClick={() => onEdit(p, c)} className="block min-h-16 w-full px-2 py-3 text-left hover:bg-accent max-xl:pr-0 max-xl:pl-1">
                      <span className="sr-only">{t('people.change_day_of', { name: p.name, date: localDate(c.date) })}</span>
                      <CellText p={p} cell={c} />
                    </button>
                  ) : (
                    <div className="px-2 py-3 max-xl:pr-0 max-xl:pl-1">
                      <CellText p={p} cell={c} />
                    </div>
                  )}
                </td>
              ))}
            </tr>
          ))}
          <tr className="border-t-2 border-border align-top">
            <th scope="row" className="px-3 py-3">
              {t('people.cover')}
            </th>
            {d.dates.map((x) => (
              <td key={x.date} className="border-l border-border px-2 py-3 max-xl:pr-0 max-xl:pl-1">
                <Cover day={x} />
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </section>
  );
}

function WeekHours({ p }: { p: RosterPerson }) {
  const { t } = useI18n();
  const { hours } = useHours();
  return p.planned > 0 ? <span className="tabular block pb-2 text-sm font-normal text-muted-foreground">{t('people.week_hours', { hours: hours(p.planned) })}</span> : null;
}

function CellText({ p, cell }: { p: RosterPerson; cell: Cell }) {
  const { t } = useI18n();
  const { span } = useHours();
  if (p.lastDay && p.lastDay < cell.date) return <span className="text-sm text-muted-foreground">{t('people.has_left')}</span>;
  const work = cell.entries.filter((e) => e.kind === 'work');
  return (
    <span className="tabular block text-sm">
      {cell.leave === 'approved' ? (
        <strong>{t('people.on_leave')}</strong>
      ) : work.length ? (
        work.map((e) => (
          <strong key={e.starts} className="block">
            {span(e)}
          </strong>
        ))
      ) : (
        <span className="text-muted-foreground">{t('people.day_off')}</span>
      )}
      {cell.leave !== 'approved' &&
        cell.entries
          .filter((e) => e.kind === 'break' || e.kind === 'training')
          .map((e) => (
            <span key={`${e.kind}${e.starts}`} className="block text-muted-foreground">
              {t(`people.span.${e.kind === 'break' ? 'break' : 'training'}`, { span: span(e) })}
            </span>
          ))}
      {cell.leave === 'requested' && <span className="block text-attention">{t('people.leave_asked')}</span>}
      {cell.wish && cell.leave !== 'approved' && <span className={cn('block', work.length > 0 ? 'text-attention' : 'text-muted-foreground')}>{t('people.wish')}</span>}
      {cell.elsewhere && <span className="block">{t('people.elsewhere')}</span>}
      {cell.changed && <span className="block italic text-muted-foreground">{t('people.this_day_only')}</span>}
    </span>
  );
}

/** Only the thin spots: an outlet that is open while nobody, or one person, is on. */
function Cover({ day, className }: { day: RosterDay; className?: string }) {
  const { t } = useI18n();
  if (day.open.length === 0) return <p className={cn('text-sm text-muted-foreground', className)}>{t('people.closed')}</p>;
  const none = day.cover.filter((c) => c.people === 0);
  const most = Math.max(...day.cover.map((c) => c.people));
  const least = Math.min(...day.cover.map((c) => c.people));
  if (none.length === 0) return <p className={cn('text-sm', className)}>{least === most ? t('people.cover_same', { n: most }) : t('people.cover_range', { least, most })}</p>;
  return (
    <div className={cn('text-sm', className)}>
      <Badge tone="attention" icon={TriangleAlert}>
        {t('people.nobody')}
      </Badge>
      {none.map((c) => (
        <span key={c.starts} className="tabular mt-1 block">
          {clockText(c.starts)}–{clockText(c.ends)}
        </span>
      ))}
    </div>
  );
}

interface DayProps {
  person: RosterPerson;
  cell: Cell;
  people: RosterPerson[];
  onClose(): void;
  onDone(v: Affected[]): void;
}
/** The hours of a day as they count: nothing is planned for someone who has left. */
const planned = (p: RosterPerson, c: Cell | undefined) => (c && !(p.lastDay && p.lastDay < c.date) ? c.entries.filter((e) => e.kind !== 'off') : []);

function DayForm({ person, cell, people, onClose, onDone }: DayProps) {
  const { t, localDate } = useI18n();
  const branch = useBranch();
  const today = useToday();
  const start = cell.entries.filter((e) => e.kind !== 'off');
  const [mode, setMode] = useState<'work' | 'off'>(start.length ? 'work' : 'off');
  const [entries, setEntries] = useState<EntryDraft[]>(() => (start.length ? start.map(draft) : [usualShift()]));
  const save = useAction<{ affected: Affected[] }>({ refresh: [['roster'], ['team', branch.id], ['reassign']], onDone: (r) => onDone(r.affected) });
  const { span } = useHours();
  const own = planned(person, cell);
  // Someone on leave can give hours away, but not take any.
  const others = people.flatMap((p) => {
    const c = p.days.find((x) => x.date === cell.date);
    if (!c || p.id === person.id || (p.lastDay && p.lastDay < cell.date)) return [];
    const theirs = planned(p, c);
    if (theirs.length + own.length === 0 || (own.length > 0 && c.leave === 'approved') || (theirs.length > 0 && cell.leave === 'approved')) return [];
    const work = theirs.filter((e) => e.kind === 'work').map(span);
    return [{ id: p.id, label: `${p.name}, ${work.length ? work.join(', ') : t('people.day_off')}` }];
  });
  const [second, setSecond] = useState('');
  const [back, setBack] = useState('');
  const taker = people.find((p) => p.id === second);
  // Days of this week on which the other person works and this one is free, so that they can give a shift in return.
  const returns =
    taker &&
    own.length > 0 &&
    planned(
      taker,
      taker.days.find((d) => d.date === cell.date),
    ).length === 0
      ? person.days.filter(
          (d) =>
            d.date >= today &&
            d.date !== cell.date &&
            d.leave !== 'approved' &&
            !(person.lastDay && person.lastDay < d.date) &&
            planned(person, d).length === 0 &&
            planned(
              taker,
              taker.days.find((x) => x.date === d.date),
            ).some((e) => e.kind === 'work'),
        )
      : [];
  const theirs = (date: string) =>
    planned(
      taker ?? person,
      taker?.days.find((x) => x.date === date),
    )
      .filter((e) => e.kind === 'work')
      .map(span)
      .join(', ');
  const swap = () => save.run({ path: `/v1/branches/${branch.id}/roster/swap`, body: { date: cell.date, first: person.id, second, back: back || null } });
  const send = (list: Entry[]) =>
    save.run({
      path: `/v1/branches/${branch.id}/team/${person.id}/exceptions`,
      body: { date: cell.date, entries: list.map(({ kind, starts, ends }) => ({ kind, starts, ends })) },
    });
  return (
    <FormSheet
      title={person.name}
      description={localDate(cell.date, 'full')}
      action={t('people.save_day')}
      busy={save.busy}
      onClose={onClose}
      onSave={() => send(mode === 'off' ? [{ kind: 'off', starts: 0, ends: 1440 }] : entries)}
      extra={
        cell.changed && (
          <Button variant="outline" busy={save.busy} onClick={() => send([])}>
            {t('people.back_to_week')}
          </Button>
        )
      }
    >
      {cell.leave && <Note tone="attention">{t(cell.leave === 'approved' ? 'people.leave_on_day' : 'people.leave_asked')}</Note>}
      {cell.wish && cell.leave !== 'approved' && <Note tone="attention">{t('people.wish_on_day', { name: person.name })}</Note>}
      <p className="text-muted-foreground">{t('people.day_form_hint')}</p>
      <Choices<'work' | 'off'>
        layout="chips"
        label={t('common.status')}
        value={mode}
        onValue={setMode}
        options={[
          { value: 'work', label: t('people.working') },
          { value: 'off', label: t('people.day_off') },
        ]}
      />
      {mode === 'work' && <EntriesEditor entries={entries} onChange={setEntries} />}
      {others.length > 0 && (
        <section className="grid gap-3 border-t border-border pt-5">
          <Field label={t('people.swap')} hint={t('people.swap_hint')} optional>
            <Select
              value={second}
              onChange={(e) => {
                setSecond(e.target.value);
                setBack('');
              }}
            >
              <option value="">{t('people.swap_choose')}</option>
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          {taker && returns.length > 0 && (
            <Field label={t('people.swap_back')} hint={t('people.swap_back_hint', { name: person.name })} optional>
              <Select value={back} onChange={(e) => setBack(e.target.value)}>
                <option value="">{t('people.swap_back_none')}</option>
                {returns.map((d) => (
                  <option key={d.date} value={d.date}>
                    {localDate(d.date)}, {theirs(d.date)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {second && (
            <Button variant="outline" className="justify-self-start" busy={save.busy} onClick={swap}>
              {t('people.swap_do')}
            </Button>
          )}
        </section>
      )}
    </FormSheet>
  );
}

function CopyWeek({ from, onClose, onDone }: { from: string; onClose(): void; onDone(v: Affected[]): void }) {
  const { t, localDate } = useI18n();
  const branch = useBranch();
  const today = useToday();
  const weeks = Array.from({ length: 12 }, (_, i) => addDays(monday(today), i * 7)).filter((w) => w !== from);
  const next = addDays(from, 7);
  const [to, setTo] = useState(weeks.includes(next) ? next : (weeks[0] ?? next));
  const save = useAction<{ affected: Affected[] }>({ refresh: [['roster'], ['team', branch.id], ['reassign']], onDone: (r) => onDone(r.affected) });
  const range = (w: string) => t('people.week_range', { from: localDate(w, 'short'), to: localDate(addDays(w, 6), 'short') });
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('people.copy_week')}
      description={t('people.copy_week_hint', { week: range(from) })}
      footer={
        <Button busy={save.busy} onClick={() => save.run({ path: `/v1/branches/${branch.id}/roster/copy`, body: { from, to } })}>
          {t('people.copy_week')}
        </Button>
      }
    >
      <Field label={t('people.copy_to')} hint={t('people.copy_replaces')}>
        <Select value={to} onChange={(e) => setTo(e.target.value)}>
          {weeks.map((w) => (
            <option key={w} value={w}>
              {range(w)}
            </option>
          ))}
        </Select>
      </Field>
    </Sheet>
  );
}
