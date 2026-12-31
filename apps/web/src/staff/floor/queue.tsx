import { useQuery } from '@tanstack/react-query';
import { toInstant } from '@tbl/domain';
import { Ellipsis, MonitorSmartphone, Plus, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { FormSheet } from '@/components/form-sheet';
import { NewTab } from '@/components/new-tab';
import { Badge, Button, Checkbox, Choices, Empty, Field, Group, Input, Loaded, Menu, MenuItem, Note } from '@/components/ui';
import { StateBadge, type VisitState } from '@/components/visits';
import { ApiFailure, get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { type DeskReadiness, type Selection, selectionReady, useDeskCatalog, useToday, visitLists } from './data.ts';
import { KnownGuest } from './known-guest.tsx';
import { type Person, PersonPicker, useByPhone } from './lookup.tsx';
import { ServicePicker } from './services.tsx';
import { FormsLine, LinkBox, useCheckIn } from './visit-actions.tsx';
import { VisitDrawer } from './visit-drawer.tsx';

interface Ticket {
  id: string;
  number: number;
  name: string;
  /** Empty for those who may not look up clients. */
  phone: string;
  state: 'waiting' | 'called';
  at: number;
  services: Bilingual[];
  selections: Selection[];
  estimate: number | null;
  byHand: boolean;
}
interface Queue {
  asOf: number;
  capacity: { people: { working: number; free: number }; places: { working: number; free: number } };
  tickets: Ticket[];
}
interface Arrival {
  id: string;
  code: string;
  state: VisitState;
  starts: number;
  ends: number;
  arrivedAt: number | null;
  expectedAt: number | null;
  /** No finished visit before this one is on record. */
  first: boolean;
  client: string | null;
  titleId: string;
  titleEn: string;
  staff: string | null;
  readiness: DeskReadiness;
}

export default function ArrivalsPage() {
  const { t } = useI18n();
  const b = useBranch();
  const { can } = useSession();
  const [adding, setAdding] = useState(false);
  const [visit, setVisit] = useState<string | null>(null);
  const walkIns = b.features.includes('walk_ins');
  return (
    <>
      <PageHeader
        title={t('desk.arrivals')}
        actions={
          walkIns &&
          can('visits.write') && (
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden /> {t('desk.queue_add')}
            </Button>
          )
        }
      />
      <div className="grid items-start gap-10 xl:grid-cols-2">
        <Expected onVisit={setVisit} />
        {walkIns ? <WalkIns onVisit={setVisit} /> : <Note>{t('desk.walk_ins_off')}</Note>}
      </div>
      <AddGuest open={adding} onClose={() => setAdding(false)} />
      <VisitDrawer visitId={visit} wish={null} onClose={() => setVisit(null)} />
    </>
  );
}

function Expected({ onVisit }: { onVisit(id: string): void }) {
  const { t, pick, time } = useI18n();
  const b = useBranch();
  const { can } = useSession();
  const [q, setQ] = useState('');
  const checkIn = useCheckIn();
  const list = useQuery({ queryKey: ['arrivals', b.id], queryFn: () => get<{ asOf: number; visits: Arrival[] }>(`/v1/branches/${b.id}/arrivals`), refetchInterval: 60_000 });
  return (
    <section className="grid gap-4">
      <h2>{t('desk.expected')}</h2>
      <Field label={t('desk.expected_search')}>
        <Input type="search" autoComplete="off" value={q} onChange={(e) => setQ(e.target.value)} />
      </Field>
      <Loaded query={list}>
        {({ asOf, visits }) => {
          const wanted = q.trim().toLowerCase();
          const shown = visits.filter((v) => !wanted || v.code.toLowerCase() === wanted.replace(/\s/g, '') || (v.client ?? '').toLowerCase().includes(wanted));
          if (!shown.length) return <Empty title={t(wanted ? 'desk.expected_no_match' : 'desk.expected_empty')} />;
          return (
            <ul className="border-t border-border">
              {shown.map((v) => {
                const late = v.state === 'confirmed' && asOf > v.starts + 300;
                return (
                  <li key={v.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border py-2">
                    <button
                      type="button"
                      onClick={() => onVisit(v.id)}
                      className="grid min-w-0 flex-1 basis-48 grid-cols-[3.75rem_1fr] gap-x-3 rounded-md py-1 text-left hover:bg-secondary"
                    >
                      <span className="tabular text-lg font-bold">{time(v.starts, b.timeZone)}</span>
                      <span className="min-w-0">
                        <span className="block break-words font-bold">{v.client ?? v.code}</span>
                        <span className="block text-sm text-muted-foreground">
                          {pick({ id: v.titleId, en: v.titleEn })}
                          {v.staff ? `, ${v.staff}` : ''}
                        </span>
                        {late && <span className="block text-sm font-bold text-attention">{t('desk.late', { n: Math.floor((asOf - v.starts) / 60) })}</span>}
                        {v.first && (
                          <span className="flex items-center gap-1.5 text-sm font-bold">
                            <Sparkles className="size-4 shrink-0" aria-hidden />
                            {t('desk.first_visit')}
                          </span>
                        )}
                        {v.expectedAt && <span className="tabular block text-sm font-bold text-attention">{t('desk.expected_at', { time: time(v.expectedAt, b.timeZone) })}</span>}
                        {v.state === 'arrived' && v.arrivedAt && <span className="block text-sm">{t('desk.waiting_since', { time: time(v.arrivedAt, b.timeZone) })}</span>}
                        {v.state !== 'in_service' && <FormsLine readiness={v.readiness} />}
                      </span>
                    </button>
                    {v.state === 'confirmed' && can('visits.write') ? (
                      <Button variant="outline" onClick={() => checkIn.ask(v.id, v.client ?? v.code)}>
                        {t('desk.check_in')}
                      </Button>
                    ) : (
                      <StateBadge state={v.state} />
                    )}
                  </li>
                );
              })}
            </ul>
          );
        }}
      </Loaded>
      {checkIn.dialog}
    </section>
  );
}

function WalkIns({ onVisit }: { onVisit(id: string): void }) {
  const { t } = useI18n();
  const b = useBranch();
  const list = useQuery({ queryKey: ['queue', b.id], queryFn: () => get<Queue>(`/v1/branches/${b.id}/queue`), refetchInterval: 45_000 });
  const branches = useQuery({ queryKey: ['public-branches'], queryFn: () => get<{ branches: { id: string; slug: string }[] }>('/v1/catalog'), staleTime: 3_600_000 });
  const [starting, setStarting] = useState<Ticket | null>(null);
  const slug = branches.data?.branches.find((x) => x.id === b.id)?.slug;
  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>{t('desk.queue')}</h2>
        {slug && (
          <a className="inline-flex min-h-11 items-center gap-2 underline underline-offset-4" href={`/queue/${slug}`} target="_blank" rel="noreferrer">
            <MonitorSmartphone className="size-5" aria-hidden /> {t('desk.queue_board')} <NewTab />
          </a>
        )}
      </div>
      <Loaded query={list}>
        {(q) => (
          <>
            {/* Without a team or places there is nothing to count yet. */}
            {q.capacity.people.working + q.capacity.places.working > 0 && (
              <p className="text-muted-foreground">
                {t('desk.capacity', { people: q.capacity.people.free, staff: q.capacity.people.working, places: q.capacity.places.free, all: q.capacity.places.working })}
              </p>
            )}
            {q.tickets.length ? (
              <ol className="border-t border-border">
                {q.tickets.map((x) => (
                  <TicketRow key={x.id} ticket={x} first={q.tickets.find((y) => y.state === 'waiting')?.id === x.id} onStart={() => setStarting(x)} />
                ))}
              </ol>
            ) : (
              <Empty title={t('desk.queue_empty')}>{t('desk.queue_empty_hint')}</Empty>
            )}
          </>
        )}
      </Loaded>
      {starting && <StartDialog ticket={starting} onClose={() => setStarting(null)} onVisit={onVisit} />}
    </section>
  );
}

function TicketRow({ ticket: x, first, onStart }: { ticket: Ticket; first: boolean; onStart(): void }) {
  const { t, pick, time } = useI18n();
  const b = useBranch();
  const { can } = useSession();
  const [dialog, setDialog] = useState<'skip' | 'estimate' | null>(null);
  const base = `/v1/branches/${b.id}/queue/${x.id}`;
  const act = useAction({ refresh: [['queue', b.id]], success: null });
  const call = async () => {
    if (!first) return setDialog('skip');
    // Another desk may have put someone back in line a moment ago.
    await act.runAsync({ path: `${base}/call`, body: {} }).catch((e) => {
      if (e instanceof ApiFailure && e.code === 'earlier_waiting') setDialog('skip');
    });
  };
  const wait = x.estimate === null ? t('desk.estimate_none') : t(x.byHand ? 'desk.estimate_by_hand' : 'desk.estimate', { time: time(x.estimate, b.timeZone) });
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border py-3">
      <span className="tabular w-10 shrink-0 font-serif text-3xl font-bold">{x.number}</span>
      <span className="min-w-0 flex-1 basis-44">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-bold">{x.name}</span>
          {x.state === 'called' && <Badge tone="success">{t('desk.queue_called')}</Badge>}
        </span>
        <span className="block text-sm text-muted-foreground">{x.services.length ? x.services.map(pick).join(', ') : t('desk.queue_no_service')}</span>
        <span className="tabular block text-sm">
          {t('desk.queue_since', { time: time(x.at, b.timeZone) })}. {wait}.
        </span>
      </span>
      {can('visits.write') && (
        <span className="flex gap-2">
          {x.state === 'waiting' ? (
            <Button variant={first ? 'default' : 'outline'} busy={act.busy} onClick={call}>
              {t('desk.queue_call')}
            </Button>
          ) : (
            <Button onClick={onStart}>{t('desk.queue_start')}</Button>
          )}
          <Menu
            trigger={
              <Button variant="ghost" size="icon" aria-label={t('desk.queue_more', { name: x.name })}>
                <Ellipsis aria-hidden />
              </Button>
            }
          >
            {x.state === 'waiting' && <MenuItem onSelect={onStart}>{t('desk.queue_start')}</MenuItem>}
            {x.state === 'called' && <MenuItem onSelect={() => act.run({ path: `${base}/return` })}>{t('desk.queue_return')}</MenuItem>}
            <MenuItem onSelect={() => setDialog('estimate')}>{t('desk.queue_estimate')}</MenuItem>
            <MenuItem onSelect={() => act.run({ path: `${base}/leave` })}>{t('desk.queue_leave')}</MenuItem>
          </Menu>
        </span>
      )}
      {dialog === 'skip' && <SkipDialog ticket={x} onClose={() => setDialog(null)} />}
      {dialog === 'estimate' && <EstimateDialog ticket={x} onClose={() => setDialog(null)} />}
    </li>
  );
}

/** Someone earlier is still waiting, so calling this guest first is a deliberate choice with a reason. */
function SkipDialog({ ticket, onClose }: { ticket: Ticket; onClose(): void }) {
  const { t } = useI18n();
  const b = useBranch();
  const [why, setWhy] = useState<'away' | 'no_capacity' | null>(null);
  const call = useAction({ refresh: [['queue', b.id]], success: null, onDone: onClose });
  return (
    <FormSheet
      side="center"
      title={t('desk.skip_title', { name: ticket.name })}
      description={t('desk.skip_hint')}
      action={t('desk.queue_call')}
      busy={call.busy}
      onClose={onClose}
      onSave={() => call.run({ path: `/v1/branches/${b.id}/queue/${ticket.id}/call`, body: { skipReason: why } })}
    >
      <Choices<'away' | 'no_capacity'>
        label={t('common.reason')}
        value={why}
        onValue={setWhy}
        needed={!why && t('common.wrong.choose')}
        options={[
          { value: 'away', label: t('desk.skip_away') },
          { value: 'no_capacity', label: t('desk.skip_capacity') },
        ]}
      />
    </FormSheet>
  );
}

function EstimateDialog({ ticket, onClose }: { ticket: Ticket; onClose(): void }) {
  const { t, time } = useI18n();
  const b = useBranch();
  const today = useToday();
  const [at, setAt] = useState(ticket.estimate ? time(ticket.estimate, b.timeZone) : '');
  const save = useAction({ refresh: [['queue', b.id]], onDone: onClose });
  const path = `/v1/branches/${b.id}/queue/${ticket.id}/estimate`;
  return (
    <FormSheet
      side="center"
      title={t('desk.queue_estimate')}
      description={t('desk.estimate_hint')}
      action={t('desk.estimate_save')}
      extra={
        ticket.byHand && (
          <Button variant="outline" onClick={() => save.run({ path, body: { at: null } })}>
            {t('desk.estimate_auto')}
          </Button>
        )
      }
      busy={save.busy}
      onClose={onClose}
      onSave={() => save.run({ path, body: { at: toInstant(today, Number(at.slice(0, 2)) * 60 + Number(at.slice(3, 5)), b.timeZone) } })}
    >
      <Field label={t('desk.estimate_time')}>
        <Input type="time" required value={at} onChange={(e) => setAt(e.target.value)} />
      </Field>
    </FormSheet>
  );
}

function AddGuest({ open, onClose }: { open: boolean; onClose(): void }) {
  const { t } = useI18n();
  const b = useBranch();
  const catalog = useDeskCatalog();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [selections, setSelections] = useState<Selection[]>([]);
  const [person, setPerson] = useState<Person | null>(null);
  const [linking, setLinking] = useState(false);
  const [number, setNumber] = useState<number | null>(null);
  const matches = useByPhone(phone, open && !person);
  const add = useAction<{ number: number }>({ refresh: [['queue', b.id]], success: null, onDone: (r) => setNumber(r.number) });
  useEffect(() => {
    if (!open) return;
    setName('');
    setPhone('');
    setPerson(null);
    setLinking(false);
    setSelections([]);
    setNumber(null);
  }, [open]);
  const know = (p: Person | null) => {
    setPerson(p);
    if (p?.kind !== 'known') return;
    // The ticket keeps the name and number, by which the client is found again when the visit starts.
    setName(p.client.name);
    if (p.client.phone) setPhone(p.client.phone);
    setLinking(false);
  };
  const unready = selections.length > 0 && !selectionReady(selections, catalog.data?.services ?? []);
  if (!open) return null;
  return (
    <FormSheet
      title={t('desk.queue_add')}
      description={t('desk.queue_add_hint')}
      action={number === null ? t('desk.queue_give') : null}
      extra={number !== null && <Button onClick={onClose}>{t('common.close')}</Button>}
      busy={add.busy}
      onClose={onClose}
      onSave={() => add.run({ path: `/v1/branches/${b.id}/queue`, body: { name: name.trim(), phone: phone.trim(), selections } })}
    >
      {number !== null ? (
        <div role="status" className="grid gap-2">
          <p>{t('desk.queue_number_for', { name: name.trim() })}</p>
          <p className="tabular font-serif text-6xl font-bold">{number}</p>
          <p className="text-muted-foreground">{t('desk.queue_number_hint')}</p>
        </div>
      ) : (
        <>
          {linking ? (
            <div className="grid gap-2">
              <Group label={t('desk.start_known')} needed={!name.trim() && t('desk.need_client')}>
                <PersonPicker knownOnly value={person} onValue={know} first={name.trim()} />
              </Group>
              <div>
                <Button variant="link" onClick={() => setLinking(false)}>
                  {t('desk.guest_new')}
                </Button>
              </div>
            </div>
          ) : (
            <>
              {!person && (
                <>
                  <Field label={t('common.name')} needed={!name.trim() && t('common.wrong.missing')}>
                    <Input required maxLength={80} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
                  </Field>
                  <Field label={t('common.phone')} optional>
                    <Input type="tel" maxLength={20} autoComplete="off" value={phone} onChange={(e) => setPhone(e.target.value)} />
                  </Field>
                </>
              )}
              <KnownGuest matches={matches} phone={phone} person={person} onPerson={know} onAgain={selections.length ? undefined : setSelections} />
              {!person && (
                <div>
                  <Button variant="link" onClick={() => setLinking(true)}>
                    {t('desk.start_known')}
                  </Button>
                </div>
              )}
            </>
          )}
          <Group label={t('desk.services')} needed={unready && t('desk.need_service')}>
            <ServicePicker value={selections} onValue={setSelections} />
          </Group>
        </>
      )}
    </FormSheet>
  );
}

/** Seat a guest now. The person and the chair are reserved in the same step as the visit. */
function StartDialog({ ticket: x, onClose, onVisit }: { ticket: Ticket; onClose(): void; onVisit(id: string): void }) {
  const { t, time, problem } = useI18n();
  const b = useBranch();
  const today = useToday();
  const catalog = useDeskCatalog();
  const [selections, setSelections] = useState(x.selections);
  const [person, setPerson] = useState<Person | null>(null);
  const [linking, setLinking] = useState(false);
  const matches = useByPhone(x.phone, !person);
  const met = useRef(false);
  useEffect(() => {
    // The same number and the same name is the same client. A family that shares a number is asked who it is.
    const [only] = matches;
    if (met.current || !only || matches.length > 1) return;
    met.current = true;
    if (only.here && only.name.trim().toLowerCase() === x.name.trim().toLowerCase()) setPerson({ kind: 'known', client: only });
  }, [matches, x.name]);
  const [explained, setExplained] = useState(false);
  const [done, setDone] = useState<{ visitId: string; token: string; ends: number } | null>(null);
  const start = useAction<{ visitId: string; token: string; ends: number }>({
    refresh: visitLists(b.id),
    success: null,
    quiet: true,
    onDone: setDone,
  });
  const noRoom = start.error instanceof ApiFailure && ['slot_unavailable', 'resource_conflict'].includes(start.error.code);
  return (
    <FormSheet
      title={t('desk.start_title', { name: x.name })}
      description={done ? undefined : t('desk.start_hint')}
      action={done ? null : t('desk.queue_start')}
      extra={
        done && (
          <Button
            onClick={() => {
              onClose();
              onVisit(done.visitId);
            }}
          >
            {t('desk.open_visit')}
          </Button>
        )
      }
      busy={start.busy}
      onClose={onClose}
      onSave={() =>
        start.run({
          path: `/v1/branches/${b.id}/queue/${x.id}/start`,
          body: { selections, clientId: person?.kind === 'known' ? person.client.id : null, phone: '', termsExplained: true },
        })
      }
    >
      {done ? (
        <div className="grid gap-4">
          <Note tone="success" live>
            {t('desk.start_done', { time: time(done.ends, b.timeZone) })}
          </Note>
          <LinkBox path={`/visit#${done.token}`} label={t('desk.link_for', { name: x.name })} />
        </div>
      ) : (
        <>
          {start.error && (
            <Note tone="attention" live title={noRoom ? t('desk.start_no_room') : undefined}>
              {noRoom ? (
                <>
                  <p>{t('desk.start_no_room_hint')}</p>
                  <Link className="underline underline-offset-4" to={`/team/calendar?view=day&date=${today}`}>
                    {t('desk.see_in_calendar')}
                  </Link>
                </>
              ) : (
                problem(start.error)
              )}
            </Note>
          )}
          {linking && !person ? (
            <div className="grid gap-2">
              <p className="font-bold">{t('desk.start_known')}</p>
              <PersonPicker knownOnly value={person} onValue={setPerson} first={x.name} />
            </div>
          ) : (
            <KnownGuest matches={matches} phone={x.phone} person={person} onPerson={setPerson} onAgain={selections.length ? undefined : setSelections} />
          )}
          {!linking && !person && (
            <div>
              <Button variant="link" onClick={() => setLinking(true)}>
                {t('desk.start_known')}
              </Button>
            </div>
          )}
          <Group label={t('desk.services')} needed={!selectionReady(selections, catalog.data?.services ?? []) && t('desk.need_service')}>
            <ServicePicker value={selections} onValue={setSelections} />
          </Group>
          <Checkbox
            label={t('desk.terms_explained')}
            hint={t('desk.terms_explained_hint')}
            needed={!explained && t('desk.need_terms')}
            checked={explained}
            onCheckedChange={(v) => setExplained(v === true)}
          />
        </>
      )}
    </FormSheet>
  );
}
