import { useQuery } from '@tanstack/react-query';
import { UserRoundSearch } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Button, Field, Note, Select, Sheet, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { List, Row, Section, useToday } from '../stock/parts.tsx';
import type { MyDay } from './my-roster.tsx';
import { type Affected, type Entry, useHours } from './parts.tsx';

interface ShiftCover {
  id: string;
  date: string;
  name: string;
  note: string;
  /** Who offered to take the shift, while a manager still has to agree. */
  taker: string | null;
  mine: boolean;
  /** The offer is your own. */
  offered: boolean;
  /** You are free that day. */
  takes: boolean;
  entries: Entry[];
}

function useCovers() {
  const b = useBranch();
  return useQuery({ queryKey: ['shift-covers', b.id], queryFn: () => get<{ covers: ShiftCover[] }>(`/v1/branches/${b.id}/shift-covers`) }).data?.covers ?? [];
}

function useWork() {
  const { span } = useHours();
  return (entries: readonly Entry[]) =>
    entries
      .filter((e) => e.kind === 'work')
      .map(span)
      .join(', ');
}

/** The shift itself: the day, whose it is, its hours and the note. */
function CoverText({ c, state }: { c: ShiftCover; state: string }) {
  const { t } = useI18n();
  const work = useWork()(c.entries);
  return (
    <>
      <span className="tabular block">
        {c.mine ? t('people.cover_yours') : t('people.cover_of', { name: c.name })}
        {', '}
        {work || t('people.cover_gone')}
      </span>
      {c.note && <span className="block break-words text-foreground">{c.note}</span>}
      {state && <span className="block">{state}</span>}
    </>
  );
}

/** Shifts that need someone: the own requests, and those of colleagues on days this person is free. */
export function Covers() {
  const { t, localDate } = useI18n();
  const b = useBranch();
  const covers = useCovers().filter((c) => c.mine || c.offered || c.takes);
  const refresh = [['shift-covers', b.id], ['notices']];
  const offer = useAction({ refresh, success: 'people.cover_taken' });
  const back = useAction({ refresh });
  if (covers.length === 0) return null;
  const path = (c: ShiftCover, what: string) => ({ path: `/v1/branches/${b.id}/shift-covers/${c.id}/${what}` });
  return (
    <Section title={t('people.covers')}>
      <List label={t('people.covers')}>
        {covers.map((c) => {
          const day = localDate(c.date);
          const act = c.takes ? 'people.cover_take' : c.mine ? 'people.cover_stop' : 'people.cover_take_back';
          return (
            <Row
              key={c.id}
              title={day}
              detail={
                <CoverText
                  c={c}
                  state={c.offered ? t('people.cover_you_offered') : c.mine ? (c.taker ? t('people.cover_offered', { name: c.taker }) : t('people.cover_open')) : ''}
                />
              }
              end={
                <Button
                  variant={c.takes ? 'default' : 'outline'}
                  busy={offer.busy || back.busy}
                  aria-label={`${t(act)}: ${c.mine ? '' : `${c.name}, `}${day}`}
                  onClick={() => (c.takes ? offer.run(path(c, 'offer')) : back.run(path(c, 'withdraw')))}
                >
                  {t(act)}
                </Button>
              }
            />
          );
        })}
      </List>
    </Section>
  );
}

/** Ask for someone to take over one of the shifts of the week that is shown. */
export function AskCover({ days }: { days: readonly MyDay[] }) {
  const { t, localDate } = useI18n();
  const b = useBranch();
  const today = useToday();
  const work = useWork();
  const asked = useCovers().filter((c) => c.mine);
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState('');
  const [note, setNote] = useState('');
  const close = () => {
    setOpen(false);
    setDate('');
    setNote('');
  };
  const save = useAction({ refresh: [['shift-covers', b.id]], success: 'people.cover_sent', onDone: close });
  // Shifts in another outlet are asked for there.
  const shifts = days.flatMap((d) => {
    const here = d.shifts.find((s) => s.branch === null && !s.closed);
    const hours = here ? work(here.entries) : '';
    return hours && d.date >= today && d.leave !== 'approved' && !asked.some((c) => c.date === d.date) ? [{ date: d.date, hours }] : [];
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.run({ path: `/v1/branches/${b.id}/shift-covers`, body: { date, note } });
  };
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <UserRoundSearch aria-hidden /> {t('people.cover_ask')}
      </Button>
      {open && (
        <Sheet
          open
          onOpenChange={close}
          title={t('people.cover_ask')}
          description={t('people.cover_ask_hint')}
          footer={
            shifts.length > 0 && (
              <Button type="submit" form="cover" busy={save.busy}>
                {t('people.cover_ask')}
              </Button>
            )
          }
        >
          {shifts.length === 0 ? (
            <Note>{t('people.cover_none')}</Note>
          ) : (
            <form id="cover" onSubmit={submit} className="grid gap-5">
              <Field label={t('people.cover_shift')}>
                <Select required value={date} onChange={(e) => setDate(e.target.value)}>
                  <option value="">{t('people.cover_choose')}</option>
                  {shifts.map((s) => (
                    <option key={s.date} value={s.date}>
                      {localDate(s.date)}, {s.hours}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('people.cover_note')} hint={t('people.cover_note_hint')} optional>
                <Textarea maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
              </Field>
            </form>
          )}
        </Sheet>
      )}
    </>
  );
}

/** For whoever plans the roster: agree to who takes a shift over, or leave the hours as they are. */
export function CoverDecisions({ onDone }: { onDone(v: Affected[]): void }) {
  const { t, localDate } = useI18n();
  const b = useBranch();
  const covers = useCovers();
  const refresh = [['shift-covers', b.id], ['roster'], ['team', b.id], ['reassign'], ['notices']];
  const approve = useAction<{ affected: Affected[] }>({ refresh, success: 'people.cover_approved', onDone: (r) => onDone(r.affected) });
  const decline = useAction({ refresh });
  if (covers.length === 0) return null;
  const busy = approve.busy || decline.busy;
  const change = (c: ShiftCover, yes: boolean) => ({ path: `/v1/branches/${b.id}/shift-covers/${c.id}/decide`, body: { approve: yes } });
  return (
    <Section title={t('people.covers')}>
      <List label={t('people.covers')}>
        {covers.map((c) => {
          const what = `${c.name}, ${localDate(c.date)}`;
          return (
            <Row
              key={c.id}
              title={localDate(c.date)}
              detail={<CoverText c={{ ...c, mine: false }} state={c.taker ? t('people.cover_waits', { name: c.taker }) : t('people.cover_open')} />}
              end={
                <>
                  <Button variant="outline" busy={busy} aria-label={`${t('people.decline')}: ${what}`} onClick={() => decline.run(change(c, false))}>
                    {t('people.decline')}
                  </Button>
                  {c.taker && (
                    <Button busy={busy} aria-label={`${t('people.accept')}: ${what}`} onClick={() => approve.run(change(c, true))}>
                      {t('people.accept')}
                    </Button>
                  )}
                </>
              }
            />
          );
        })}
      </List>
    </Section>
  );
}
