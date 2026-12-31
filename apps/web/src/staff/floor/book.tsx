import { useQueryClient } from '@tanstack/react-query';
import { addDays, dayBounds, toLocal } from '@tbl/domain';
import { type ReactNode, useCallback, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { LoadedPage } from '@/components/page';
import { Button, Checkbox, Choices, Field, Loaded, Note, Select, Textarea } from '@/components/ui';
import { ApiFailure } from '@/lib/api';
import { dateOr } from '@/lib/dates';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useUnsaved } from '@/lib/unsaved';
import { useAction } from '@/lib/use-action';
import { ActionBar, goTo } from './bar.tsx';
import { ClientVisits } from './client-visits.tsx';
import { type Availability, later, type Selection, sameAgain, selectionReady, useClientVisits, useDeskCatalog, useDeskVisit, useToday, visitLists } from './data.ts';
import { onSubmit, type Person, PersonPicker, personBody, personName, personPhone, personReady, personWritten } from './lookup.tsx';
import { SendTimes } from './send-times.tsx';
import { OccurrenceList, useDates } from './series.tsx';
import { ServicePicker } from './services.tsx';
import { BackToCalendar, DateAndTime } from './times.tsx';
import { LinkBox } from './visit-actions.tsx';

const TAKEN = ['slot_unavailable', 'resource_conflict', 'resource_blocked', 'series_conflict'];

interface Booked {
  token: string;
  code?: string;
  starts?: number;
  visits?: { id: string; code: string; starts: number }[];
}

export function Section({ id, title, hint, children }: { id?: string; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="grid gap-4 border-b border-border pb-8 last:border-b-0">
      <div>
        <h2 id={id} tabIndex={id ? -1 : undefined} className="outline-none">
          {title}
        </h2>
        {hint && <p className="mt-1 text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

/** What a visit still needs, and the part of the page where it is filled in. */
const PLACE = {
  'desk.need_client': 'visit-client',
  'desk.need_service': 'visit-services',
  'desk.need_time': 'visit-time',
  'desk.need_dates': 'visit-repeat',
  'desk.need_terms': 'visit-terms',
} as const;

/** What the page starts with. */
interface Start {
  client: { id: string; name: string } | null;
  selections: Selection[];
  date: string;
  language: 'id' | 'en' | null;
  /** The free time in the calendar that this was started from. */
  spot?: { staffId: string; start: number } | null;
  /** Started from someone's place on the waiting list, with the time they were offered, if any. */
  waiting?: { start: number | null; gone: Bilingual[] };
  /** The visit this was copied from, and what of it is no longer offered. */
  copied: { on: number; gone: Bilingual[]; due: boolean; asked: boolean } | null;
}

/** One visit, or the same visit repeated, booked at the desk or by phone. */
export default function BookPage() {
  const today = useToday();
  const { timeZone } = useBranch();
  const [params] = useSearchParams();
  const state = useLocation().state as { client?: { id: string; name: string }; waiting?: Waiting } | null;
  const again = params.get('again');
  if (again) return <Again key={again} visitId={again} />;
  if (state?.client && state.waiting) return <FromList client={state.client} waiting={state.waiting} />;
  const date = dateOr(params.get('date'), today);
  const [at, staffId] = [Number(params.get('at') ?? Number.NaN), params.get('staff')];
  const spot = staffId && Number.isInteger(at) && at >= 0 && at < 1440 ? { staffId, start: dayBounds(date, timeZone).start + at * 60 } : null;
  return <Book from={{ client: state?.client ?? null, selections: [], date, language: null, spot, copied: null }} />;
}

/** The next visit starts from the last one: the same client, services, options and practitioner, on the day the client is due back. */
function Again({ visitId }: { visitId: string }) {
  const { t } = useI18n();
  const today = useToday();
  const visit = useDeskVisit(visitId);
  const catalog = useDeskCatalog();
  return (
    <LoadedPage query={visit} title={t('desk.new_visit')} back={<BackToCalendar />}>
      {(v) => (
        <Loaded query={catalog}>
          {(c) => {
            const done = v.state === 'completed' || v.state === 'in_service';
            const due = done && v.rebookDays ? addDays(toLocal(v.starts, v.branch.timeZone).date, v.rebookDays) : today;
            const { selections, gone } = sameAgain(v.items, c);
            return (
              <Book
                from={{
                  client: v.client && { id: v.client.id, name: v.client.name },
                  selections,
                  date: later(due, today),
                  language: v.client?.locale === 'en' ? 'en' : 'id',
                  copied: { on: v.starts, gone, due: due > today, asked: v.returnAsked },
                }}
              />
            );
          }}
        </Loaded>
      )}
    </LoadedPage>
  );
}

interface Waiting {
  selections: Selection[];
  titles: Bilingual[];
  date: string;
  start: number | null;
}

/** Someone from the waiting list said yes on the phone. */
function FromList({ client, waiting: w }: { client: { id: string; name: string }; waiting: Waiting }) {
  const { t } = useI18n();
  const today = useToday();
  const { timeZone } = useBranch();
  const catalog = useDeskCatalog();
  return (
    <LoadedPage query={catalog} title={t('desk.new_visit')} back={<BackToCalendar />}>
      {(c) => {
        const { selections, gone } = sameAgain(
          w.selections.map((s, n) => ({ ...s, title: w.titles[n] ?? { id: '', en: '' } })),
          c,
        );
        const date = w.start === null ? later(w.date, today) : toLocal(w.start, timeZone).date;
        return <Book from={{ client, selections, date, language: null, waiting: { start: w.start, gone }, copied: null }} />;
      }}
    </LoadedPage>
  );
}

function Book({ from }: { from: Start }) {
  const { t, date: day, time, priceRange, pick, locale } = useI18n();
  const b = useBranch();
  const queries = useQueryClient();
  const [copied, setCopied] = useState(from.copied);
  const catalog = useDeskCatalog();
  const [person, setPerson] = useState<Person | null>(from.client ? { kind: 'known', client: from.client } : null);
  const [given] = useState(from.selections);
  const [selections, setSelections] = useState(given);
  const [date, setDate] = useState(from.date);
  const [waiting, setWaiting] = useState(from.waiting);
  const [spot, setSpot] = useState(from.spot ?? null);
  const [start, setStart] = useState<number | null>(spot?.start ?? from.waiting?.start ?? null);
  const [quote, setQuote] = useState<Availability | null>(null);
  const known = person?.kind === 'known' ? person.client.id : null;
  const earlier = useClientVisits(known);
  const [spoken, setLanguage] = useState(from.language);
  const theirs = known && earlier.data ? (earlier.data.locale === 'en' ? 'en' : 'id') : null;
  const language = spoken ?? theirs ?? locale;
  const [note, setNote] = useState('');
  const [explained, setExplained] = useState(false);
  const [repeat, setRepeat] = useState(false);
  const [every, setEvery] = useState('28');
  const [times, setTimes] = useState('3');
  const [booked, setBooked] = useState<Booked | null>(null);
  useUnsaved(
    !booked &&
      ((selections !== given && selections.length > 0) || (start !== null && start !== spot?.start && start !== waiting?.start) || note.trim() !== '' || personWritten(person)),
  );
  const ready = selectionReady(selections, catalog.data?.services ?? []);
  const slot = quote?.slots.find((s) => s.start === start) ?? null;
  const save = useAction<Booked>({ refresh: [...visitLists(b.id), ['desk-times', b.id]], success: 'desk.booked', onDone: setBooked });

  const local = start === null ? null : toLocal(start, b.timeZone);
  const dates = useDates(
    ['series-preview', b.id, selections, local, every, times],
    `/v1/branches/${b.id}/series/preview`,
    { selections, date: local?.date, minute: local?.minute, everyDays: Number(every), occurrences: Number(times) },
    repeat && ready && Boolean(slot),
  );
  const { agreed } = dates;
  const onQuote = useCallback((a: Availability | null) => setQuote(a), []);

  const submit = async () => {
    if (!personReady(person) || start === null) return;
    // The price on screen is what the client was told, so it goes along.
    const shown = quote ? { acceptTotal: quote.quote.total, acceptMax: quote.quote.totalMax } : {};
    const who = { ...personBody(person), note: note.trim(), termsExplained: true, locale: language, ...shown };
    try {
      await save.runAsync(
        repeat
          ? { path: `/v1/branches/${b.id}/series`, body: { ...who, selections, everyDays: Number(every), occurrences: agreed } }
          : { path: `/v1/branches/${b.id}/visits`, body: { ...who, selections, start, source: 'reception' } },
      );
    } catch (e) {
      if (!(e instanceof ApiFailure) || ![...TAKEN, 'quote_changed'].includes(e.code)) return;
      // Everything typed stays. Only the times are read again.
      await Promise.all([queries.invalidateQueries({ queryKey: ['desk-times', b.id] }), repeat ? dates.query.refetch() : null]);
    }
  };

  if (booked) {
    const list = booked.visits ?? [{ id: '1', code: booked.code ?? '', starts: booked.starts ?? 0 }];
    const again = () => {
      setBooked(null);
      setPerson(null);
      setCopied(null);
      setLanguage(null);
      setSpot(null);
      setWaiting(undefined);
      setSelections([]);
      setStart(null);
      setNote('');
      setExplained(false);
      setRepeat(false);
    };
    return (
      <div className="grid max-w-2xl gap-6">
        <PageHeader title={t('desk.booked_for', { name: personName(person) })} description={t('desk.booked_hint')} />
        <ul className="border-t border-border">
          {list.map((v) => (
            <li key={v.id} className="tabular flex justify-between gap-4 border-b border-border py-3">
              <span className="font-bold">
                {day(v.starts, b.timeZone)}, {time(v.starts, b.timeZone)}
              </span>
              <span>{t('desk.booking_code', { code: v.code })}</span>
            </li>
          ))}
        </ul>
        <LinkBox path={`/visit#${booked.token}`} label={t('desk.link_for', { name: personName(person) })} />
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link to={`/team/calendar?date=${toLocal(list[0]?.starts ?? 0, b.timeZone).date}`}>{t('desk.see_in_calendar')}</Link>
          </Button>
          <Button variant="outline" onClick={again}>
            {t('desk.new_visit')}
          </Button>
        </div>
      </div>
    );
  }

  const total = quote ? priceRange(quote.quote.total, quote.quote.totalMax) : null;
  const missing: keyof typeof PLACE | null = !personReady(person)
    ? 'desk.need_client'
    : !ready
      ? 'desk.need_service'
      : !slot
        ? 'desk.need_time'
        : repeat && agreed.length < 2
          ? 'desk.need_dates'
          : !explained
            ? 'desk.need_terms'
            : null;
  const price = total && repeat ? t('desk.each', { price: total }) : total;
  const book = repeat ? t('desk.book_series', { count: agreed.length }) : t('desk.book');
  return (
    <>
      <PageHeader
        title={t('desk.new_visit')}
        back={<BackToCalendar date={date} />}
        actions={
          <Button asChild variant="outline">
            <Link to={`/team/calendar/group?date=${date}`}>{t('desk.group_new')}</Link>
          </Button>
        }
      />
      <form className="grid items-start gap-8 lg:grid-cols-[1fr_20rem]" onSubmit={onSubmit(() => (missing ? goTo(PLACE[missing]) : submit()))}>
        <div className="grid gap-8">
          {copied && (
            <Note>
              <p>{t(copied.due ? (copied.asked ? 'desk.copied_asked' : 'desk.copied_due') : 'desk.copied', { date: day(copied.on, b.timeZone, 'medium') })}</p>
              {copied.gone.length > 0 && <p className="mt-1 font-bold">{t('desk.copied_gone', { list: copied.gone.map(pick).join(', ') })}</p>}
            </Note>
          )}
          {waiting && (
            <Note>
              <p>{t('desk.from_list')}</p>
              {waiting.gone.length > 0 && <p className="mt-1 font-bold">{t('desk.copied_gone', { list: waiting.gone.map(pick).join(', ') })}</p>}
            </Note>
          )}
          {spot && spot.start === start && catalog.data && (
            <Note>
              {t('desk.from_spot', {
                date: day(spot.start, b.timeZone),
                time: time(spot.start, b.timeZone),
                name: catalog.data.people.find((p) => p.id === spot.staffId)?.name ?? t('desk.anyone'),
              })}
            </Note>
          )}
          <Section id={PLACE['desk.need_client']} title={t('desk.client')}>
            <PersonPicker value={person} onValue={setPerson} />
            {known && <ClientVisits query={earlier} catalog={catalog.data} by={spot?.staffId} onAgain={selections.length ? undefined : setSelections} />}
          </Section>
          <Section id={PLACE['desk.need_service']} title={t('desk.services')}>
            <ServicePicker value={selections} onValue={setSelections} by={spot?.staffId} />
          </Section>
          <Section id={PLACE['desk.need_time']} title={t('desk.when')}>
            <DateAndTime
              selections={selections}
              ready={ready}
              date={date}
              start={start}
              onDate={(d) => {
                setDate(d);
                setStart(null);
              }}
              onStart={setStart}
              onQuote={onQuote}
            />
            {ready && quote && quote.slots.length > 0 && (
              <SendTimes
                language={language}
                name={personName(person)}
                phone={personReady(person) ? personPhone(person) : ''}
                services={selections.flatMap((x) => catalog.data?.services.find((c) => c.id === x.serviceId)?.name ?? [])}
                starts={quote.slots.map((x) => x.start)}
              />
            )}
            {slot && (
              <div id={PLACE['desk.need_dates']} tabIndex={-1} className="grid gap-4 outline-none">
                <Checkbox label={t('desk.repeat')} hint={t('desk.repeat_hint')} checked={repeat} onCheckedChange={(x) => setRepeat(x === true)} />
                {repeat && (
                  <>
                    <div className="grid max-w-md grid-cols-2 gap-4">
                      <Field label={t('desk.repeat_every')}>
                        <Select value={every} onChange={(e) => setEvery(e.target.value)}>
                          {[7, 14, 21, 28, 35, 42, 56, 84].map((d) => (
                            <option key={d} value={d}>
                              {t('desk.weeks', { count: d / 7, n: d / 7 })}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label={t('desk.repeat_times')}>
                        <Select value={times} onChange={(e) => setTimes(e.target.value)}>
                          {[2, 3, 4, 5, 6, 8, 10, 12].map((n) => (
                            <option key={n} value={n}>
                              {t('desk.visits_count', { count: n })}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    </div>
                    {dates.query.isFetching && !dates.query.data ? (
                      <p role="status" className="text-muted-foreground">
                        {t('desk.checking_dates')}
                      </p>
                    ) : (
                      <Loaded query={dates.query} rows={1}>
                        {(p) => <OccurrenceList list={p.occurrences} chosen={dates.chosen} onChosen={dates.choose} skipLabel={t('desk.series_skip')} />}
                      </Loaded>
                    )}
                  </>
                )}
              </div>
            )}
          </Section>
          <Section title={t('desk.details')}>
            <div className="grid gap-2">
              <p className="font-bold">{t('desk.client_language')}</p>
              <Choices<typeof language>
                layout="chips"
                label={t('desk.client_language')}
                value={language}
                onValue={setLanguage}
                options={[
                  { value: 'id', label: <span lang="id">Bahasa Indonesia</span> },
                  { value: 'en', label: <span lang="en">English</span> },
                ]}
              />
            </div>
            <Field label={t('desk.request_note')} optional hint={t('desk.request_note_hint')}>
              <Textarea maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </Section>
        </div>
        <aside aria-label={t('desk.summary')} className="grid gap-4 rounded-xl border border-border bg-card p-5 lg:sticky lg:top-24">
          <h2>{t('desk.summary')}</h2>
          <div className="grid gap-1">
            <p className="font-bold">{personName(person) || t('desk.no_client_yet')}</p>
            {selections.map((s, n) => (
              <p key={`${s.serviceId}-${String(n)}`}>{pick(catalog.data?.services.find((x) => x.id === s.serviceId)?.name)}</p>
            ))}
            {slot && (
              <p className="tabular">
                {day(slot.start, b.timeZone)}, {time(slot.start, b.timeZone)}–{time(slot.end, b.timeZone)}
              </p>
            )}
            {slot?.staff && <p className="text-muted-foreground">{[...new Set(slot.staff.map((x) => x.name).filter(Boolean))].join(', ')}</p>}
          </div>
          {total && (
            <p className="flex justify-between gap-4 border-t border-border pt-3 font-bold">
              <span>{t(quote?.quote.priceState === 'estimate' ? 'desk.estimate_total' : 'common.total')}</span>
              <span className="tabular">{price}</span>
            </p>
          )}
          <div id={PLACE['desk.need_terms']} tabIndex={-1} className="outline-none">
            <Checkbox label={t('desk.terms_explained')} hint={t('desk.terms_explained_hint')} checked={explained} onCheckedChange={(x) => setExplained(x === true)} />
          </div>
          {missing && <p className="hidden text-sm text-muted-foreground lg:block">{t(missing)}</p>}
          <Button type="submit" size="lg" className="hidden lg:inline-flex" busy={save.busy}>
            {book}
          </Button>
        </aside>
        <ActionBar price={price} text={missing ? t(missing) : slot && `${day(slot.start, b.timeZone, 'medium')}, ${time(slot.start, b.timeZone)}`}>
          {missing ? (
            <Button key="next" size="lg" onClick={() => goTo(PLACE[missing])}>
              {t('common.next')}
            </Button>
          ) : (
            <Button key="book" type="submit" size="lg" busy={save.busy}>
              {book}
            </Button>
          )}
        </ActionBar>
      </form>
    </>
  );
}
