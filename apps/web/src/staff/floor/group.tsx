import { toInstant, toLocal } from '@tbl/domain';
import { Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { LoadedPage } from '@/components/page';
import { Button, Checkbox, Failed, Field, Input, Note, Select } from '@/components/ui';
import { TimeChoices } from '@/components/visits';
import { ApiFailure, ask } from '@/lib/api';
import { dateOr } from '@/lib/dates';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useUnsaved } from '@/lib/unsaved';
import { useAction } from '@/lib/use-action';
import { ActionBar, goTo } from './bar.tsx';
import { Section } from './book.tsx';
import { coming, MAX_PARTY, type Party, roomInParty, type Selection, selectionReady, useDeskCatalog, useParty, useToday, visitLists } from './data.ts';
import { onSubmit, type Person, PersonPicker, personBody, personName, personReady, personWritten } from './lookup.tsx';
import { ServicePicker } from './services.tsx';
import { BackToCalendar } from './times.tsx';
import { LinkBox } from './visit-actions.tsx';

interface Guest {
  key: number;
  person: Person | null;
  selections: Selection[];
  time: string;
}
interface Plan {
  ok: boolean;
  start: number;
  end: number | null;
  total: number;
  totalMax: number;
  staff: (string | null)[];
  others: number[];
}
interface Result {
  /** The link for the coordinator of a new group. */
  token?: string;
  visits: { id: string; code: string; starts: number; member: number; token: string }[];
  left: number[];
}

const minutes = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
/** Several people on one day. Everyone gets a place, or nothing is booked. */
export default function GroupPage() {
  const party = useSearchParams()[0].get('party');
  return party ? <Joining key={party} id={party} /> : <Group />;
}

/** Someone else joins a group that is already booked. */
function Joining({ id }: { id: string }) {
  const { t } = useI18n();
  const today = useToday();
  const { timeZone } = useBranch();
  const query = useParty(id);
  // The group as it was when the page opened: booking the new guest changes it.
  const [opened, setOpened] = useState<Party | null>(null);
  if (query.data && !opened) setOpened(query.data);
  return (
    <LoadedPage query={{ ...query, data: opened ?? undefined }} title={t('desk.guest_add')} back={<BackToCalendar />}>
      {(p) => {
        const room = roomInParty(p, today, timeZone);
        return room > 0 ? (
          <Group party={p} room={room} />
        ) : (
          <>
            <PageHeader title={t('desk.guest_add')} back={<BackToCalendar />} />
            <Note tone="attention">{t('desk.group_closed')}</Note>
          </>
        );
      }}
    </LoadedPage>
  );
}

function Group({ party, room = MAX_PARTY }: { party?: Party; room?: number }) {
  const { t, time, priceRange, date: day } = useI18n();
  const b = useBranch();
  const today = useToday();
  const catalog = useDeskCatalog();
  const [params] = useSearchParams();
  const next = useRef(3);
  const first = party && coming(party)[0]?.starts;
  const fewest = party ? 1 : 2;
  const [name, setName] = useState(party?.name ?? '');
  const [date, setDate] = useState(first ? toLocal(first, b.timeZone).date : dateOr(params.get('date'), today));
  const [guests, setGuests] = useState<Guest[]>(() =>
    Array.from({ length: fewest }, (_, i) => ({ key: i + 1, person: null, selections: [], time: first ? time(first, b.timeZone) : '10:00' })),
  );
  const [payer, setPayer] = useState('');
  const [partial, setPartial] = useState(false);
  const [explained, setExplained] = useState(false);
  const [plan, setPlan] = useState<Plan[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [done, setDone] = useState<Result | null>(null);
  const save = useAction<Result>({ refresh: visitLists(b.id), success: 'desk.group_booked', onDone: setDone });

  useUnsaved(!done && ((!party && name.trim() !== '') || guests.some((g) => g.selections.length > 0 || personWritten(g.person))));

  // Any change makes the checked plan out of date, also one that is still on its way.
  const asked = useRef(0);
  const outdate = () => {
    asked.current += 1;
    setPlan(null);
  };
  const change = (list: Guest[]) => {
    setGuests(list);
    outdate();
  };
  const set = (key: number, x: Partial<Guest>) => change(guests.map((g) => (g.key === key ? { ...g, ...x } : g)));
  const members = guests.map((g) => ({ selections: g.selections, start: date && g.time ? toInstant(date, minutes(g.time), b.timeZone) : 0 }));
  const ready = Boolean(date) && guests.every((g) => g.time && selectionReady(g.selections, catalog.data?.services ?? []));
  const known = guests.every((g) => personReady(g.person));
  const check = async () => {
    asked.current += 1;
    const mine = asked.current;
    setChecking(true);
    setError(null);
    try {
      const { members: plans } = await ask<{ members: Plan[] }>(`/v1/branches/${b.id}/parties/preview`, { members });
      if (mine === asked.current) setPlan(plans);
    } catch (e) {
      setError(e);
      goTo('group-finish');
    } finally {
      setChecking(false);
    }
  };
  const fits = plan?.filter((p) => p.ok).length ?? 0;
  const allFit = plan !== null && fits === plan.length;
  const submit = async () => {
    try {
      // The prices on screen are what the guests were told, so they go along.
      const told = guests.map((g, i) => ({ ...members[i], ...personBody(g.person as Person), acceptTotal: plan?.[i]?.total, acceptMax: plan?.[i]?.totalMax }));
      await save.runAsync(
        party
          ? { path: `/v1/branches/${b.id}/parties/${party.id}/guests`, body: { members: told, termsExplained: true } }
          : {
              path: `/v1/branches/${b.id}/parties`,
              body: {
                name: name.trim(),
                members: told,
                payer: payer === '' ? null : guests.findIndex((g) => String(g.key) === payer),
                allowPartial: partial && !allFit,
                termsExplained: true,
              },
            },
      );
    } catch (e) {
      if (e instanceof ApiFailure && ['party_conflict', 'slot_unavailable', 'resource_conflict', 'quote_changed'].includes(e.code)) await check();
    }
  };
  const label = (g: Guest, i: number) => personName(g.person) || t('desk.guest_n', { n: i + 1 });

  /** The first thing in the way of booking, in the order of the page, and where to put it right. */
  const missing = (): { text: string; place: string } | null => {
    if (!name.trim()) return { text: t('desk.group_need_name'), place: 'group-about' };
    if (!date) return { text: t('desk.need_date'), place: 'group-about' };
    for (const [i, g] of guests.entries()) {
      const need = !personReady(g.person)
        ? 'desk.need_client'
        : !selectionReady(g.selections, catalog.data?.services ?? [])
          ? 'desk.need_service'
          : !g.time
            ? 'desk.need_time'
            : null;
      if (need) return { text: t('desk.guest_needs', { name: label(g, i), need: t(need) }), place: `group-guest-${g.key}` };
    }
    if (!plan) return null;
    const stuck = guests.find((_, i) => !plan[i]?.ok);
    if (stuck && !(partial && fits > 0)) return { text: t('desk.group_some_fit', { n: fits, total: plan.length }), place: `group-guest-${stuck.key}` };
    return explained ? null : { text: t('desk.need_terms'), place: 'group-terms' };
  };

  if (done)
    return (
      <div className="grid max-w-2xl gap-6">
        <PageHeader
          title={t(party ? 'desk.group_joined_title' : 'desk.group_booked_title', { name })}
          description={t(party ? 'desk.group_joined_hint' : 'desk.group_booked_hint')}
        />
        {done.token && <LinkBox path={`/group#${done.token}`} label={t('desk.group_link')} />}
        <h2>{t('desk.group_guests')}</h2>
        {done.visits.map((v) => {
          const g = guests[v.member];
          return (
            <div key={v.id} className="grid gap-3 border-t border-border pt-4">
              <p className="tabular">
                <span className="font-bold">{g ? label(g, v.member) : ''}</span>, {time(v.starts, b.timeZone)}, {t('desk.booking_code', { code: v.code })}
              </p>
              <LinkBox path={`/visit#${v.token}`} label={t('desk.link_for', { name: g ? label(g, v.member) : v.code })} />
            </div>
          );
        })}
        {done.left.length > 0 && <Note tone="attention">{t('desk.group_left', { names: done.left.map((i) => (guests[i] ? label(guests[i], i) : '')).join(', ') })}</Note>}
        <div>
          <Button asChild>
            <Link to={`/team/calendar?date=${toLocal(done.visits[0]?.starts ?? 0, b.timeZone).date}`}>{t('desk.see_in_calendar')}</Link>
          </Button>
        </div>
      </div>
    );

  const need = missing();
  const total = plan
    ? priceRange(
        plan.reduce((a, p) => a + p.total, 0),
        plan.reduce((a, p) => a + p.totalMax, 0),
      )
    : '';
  return (
    <>
      <PageHeader
        title={party ? t('desk.group_join', { name: party.name }) : t('desk.group_new')}
        description={first ? day(first, b.timeZone) : t('desk.group_hint')}
        back={<BackToCalendar date={date} />}
      />
      <form className="grid max-w-3xl gap-8" onSubmit={onSubmit(submit)}>
        {party && (
          <Section title={t('desk.group_already')}>
            <ul className="border-t border-border">
              {coming(party).map((v) => (
                <li key={v.id} className="flex justify-between gap-4 border-b border-border py-2">
                  <span>{v.guest}</span>
                  <span className="tabular">
                    {time(v.starts, b.timeZone)}–{time(v.ends, b.timeZone)}
                  </span>
                </li>
              ))}
            </ul>
          </Section>
        )}
        {!party && (
          <Section id="group-about" title={t('desk.group_about')}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('desk.group_name')} hint={t('desk.group_name_hint')}>
                <Input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              <Field label={t('common.date')} hint={t('desk.group_date_hint')}>
                <Input
                  type="date"
                  required
                  min={today}
                  value={date}
                  onChange={(e) => {
                    setDate(e.target.value);
                    outdate();
                  }}
                />
              </Field>
            </div>
          </Section>
        )}
        {guests.map((g, i) => {
          const p = plan?.[i];
          return (
            <Section key={g.key} id={`group-guest-${g.key}`} title={label(g, i)}>
              <PersonPicker value={g.person} onValue={(person) => setGuests(guests.map((x) => (x.key === g.key ? { ...x, person } : x)))} />
              <ServicePicker value={g.selections} onValue={(selections) => set(g.key, { selections })} />
              <div className="flex flex-wrap items-end justify-between gap-4">
                <Field label={t('desk.start_time')} className="w-40">
                  <Input type="time" required step={900} value={g.time} onChange={(e) => set(g.key, { time: e.target.value })} />
                </Field>
                {guests.length > fewest && (
                  <Button variant="ghost" onClick={() => change(guests.filter((x) => x.key !== g.key))}>
                    <Trash2 aria-hidden /> {t('desk.guest_remove')}
                  </Button>
                )}
              </div>
              {p &&
                (p.ok ? (
                  <Note tone="success" live>
                    <span className="tabular">
                      {t('desk.guest_fits', {
                        time: `${time(p.start, b.timeZone)}–${time(p.end ?? p.start, b.timeZone)}`,
                        staff: [...new Set(p.staff.filter(Boolean))].join(', ') || t('desk.anyone'),
                        price: priceRange(p.total, p.totalMax),
                      })}
                    </span>
                  </Note>
                ) : (
                  <Note tone="attention" live title={t('desk.not_free', { time: time(p.start, b.timeZone) })}>
                    {p.others.length ? (
                      <div className="mt-2">
                        <TimeChoices label={t('desk.nearest')} starts={p.others} zone={b.timeZone} value={null} onValue={(s) => set(g.key, { time: time(s, b.timeZone) })} />
                      </div>
                    ) : (
                      t('desk.guest_no_time', { date: day(p.start, b.timeZone) })
                    )}
                  </Note>
                ))}
            </Section>
          );
        })}
        {guests.length < room && (
          <div>
            <Button variant="outline" onClick={() => change([...guests, { key: next.current++, person: null, selections: [], time: guests.at(-1)?.time ?? '10:00' }])}>
              {t('desk.guest_add')}
            </Button>
          </div>
        )}
        <Section id="group-finish" title={t('desk.group_finish')}>
          {party && <p>{party.payer ? t('desk.group_payer', { name: party.name, payer: party.payer }) : t('desk.group_each', { name: party.name })}</p>}
          {!party && (
            <Field label={t('desk.group_pays')} className="max-w-md">
              <Select value={payer} onChange={(e) => setPayer(e.target.value)}>
                <option value="">{t('desk.group_pays_each')}</option>
                {guests.map((g, i) => (
                  <option key={g.key} value={g.key}>
                    {label(g, i)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {error !== null && <Failed error={error} />}
          {plan && (
            <p role="status" className="tabular font-bold">
              {allFit ? t('desk.group_all_fit', { price: total }) : t('desk.group_some_fit', { n: fits, total: plan.length })}
            </p>
          )}
          {!party && plan && !allFit && fits > 0 && (
            <Checkbox label={t('desk.group_partial', { count: fits })} hint={t('desk.group_partial_hint')} checked={partial} onCheckedChange={(x) => setPartial(x === true)} />
          )}
          <div id="group-terms" tabIndex={-1} className="outline-none">
            <Checkbox label={t('desk.terms_explained')} hint={t('desk.terms_explained_hint')} checked={explained} onCheckedChange={(x) => setExplained(x === true)} />
          </div>
          <div className="hidden flex-wrap gap-2 lg:flex">
            <Button variant={plan ? 'outline' : 'default'} busy={checking} disabled={!ready} onClick={check}>
              {t('desk.group_check')}
            </Button>
            {plan && fits > 0 && (
              <Button type="submit" busy={save.busy} disabled={!known || !explained || (!allFit && !partial)}>
                {t('desk.group_book', { count: fits })}
              </Button>
            )}
          </div>
          {(!ready || !known || (plan && !explained)) && (
            <p className="hidden text-sm text-muted-foreground lg:block">{t(ready && known ? 'desk.need_terms' : 'desk.group_missing')}</p>
          )}
        </Section>
        <ActionBar price={allFit ? total : null} text={need?.text ?? (plan ? null : t('desk.group_check_hint'))}>
          {need ? (
            <Button key="next" size="lg" onClick={() => goTo(need.place)}>
              {t('common.next')}
            </Button>
          ) : plan ? (
            <Button key="book" type="submit" size="lg" busy={save.busy}>
              {t('desk.group_book', { count: fits })}
            </Button>
          ) : (
            <Button key="check" size="lg" busy={checking} onClick={check}>
              {t('desk.group_check')}
            </Button>
          )}
        </ActionBar>
      </form>
    </>
  );
}
