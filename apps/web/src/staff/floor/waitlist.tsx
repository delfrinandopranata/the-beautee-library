import { useQuery } from '@tanstack/react-query';
import { addDays } from '@tbl/domain';
import { Ellipsis, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { FormSheet } from '@/components/form-sheet';
import { Missing, useMistakes } from '@/components/mistakes';
import { Badge, Button, Checkbox, Choices, Confirm, Empty, Failed, Field, Group, Input, Loaded, Loading, Menu, MenuItem, Note, Sheet } from '@/components/ui';
import { TimeChoices } from '@/components/visits';
import { WishFields, WishText, type WishValue, wishParts } from '@/components/wish';
import { ApiFailure, get } from '@/lib/api';
import { cn } from '@/lib/cn';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { More } from '../more.tsx';
import { longer, useShown } from '../shown.ts';
import { later, type Selection, type Slot, selectionReady, useDeskCatalog, useToday, visitLists } from './data.ts';
import { onSubmit, type Person, PersonPicker, personBody, personReady } from './lookup.tsx';
import { ServicePicker } from './services.tsx';

interface Entry extends WishValue {
  id: string;
  clientId: string;
  client: string;
  selections: Selection[];
  services: Bilingual[];
  staff: string | null;
  state: 'waiting' | 'offered';
  at: number;
  version: number;
  offer: { id: string; starts: number; expiresAt: number } | null;
}

export default function WaitlistPage() {
  const { t } = useI18n();
  const b = useBranch();
  const { can } = useSession();
  const [adding, setAdding] = useState(false);
  const shown = useShown();
  const list = useQuery({
    ...longer(['waitlist', b.id], shown.n),
    queryFn: () => get<{ items: Entry[]; more: boolean }>(`/v1/branches/${b.id}/waitlist?shown=${shown.n}`),
    refetchInterval: 60_000,
  });
  return (
    <div className="max-w-4xl">
      <PageHeader
        title={t('desk.waitlist')}
        description={t('desk.waitlist_hint')}
        actions={
          can('visits.write') && (
            <Button onClick={() => setAdding(true)}>
              <Plus aria-hidden /> {t('desk.waitlist_add')}
            </Button>
          )
        }
      />
      <Loaded query={list}>
        {({ items }) =>
          items.length ? (
            <ol className="border-t border-border">
              {items.map((e, n) => (
                <EntryRow key={e.id} entry={e} place={n + 1} />
              ))}
            </ol>
          ) : (
            <Empty title={t('desk.waitlist_empty')}>{t('desk.waitlist_empty_hint')}</Empty>
          )
        }
      </Loaded>
      {list.data && <More more={list.data.more} shown={shown} busy={list.isPlaceholderData} />}
      <AddEntry open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

function EntryRow({ entry: e, place }: { entry: Entry; place: number }) {
  const { t, pick, date, time } = useI18n();
  const b = useBranch();
  const { can } = useSession();
  const [offering, setOffering] = useState(false);
  const [changing, setChanging] = useState(false);
  const [removing, setRemoving] = useState(false);
  const act = useAction({ refresh: [['waitlist', b.id]], onDone: () => setRemoving(false) });
  const o = e.offer;
  // What was agreed on the phone is booked from here. Whoever books what they wait for leaves the list by itself.
  const booking = { client: { id: e.clientId, name: e.client }, waiting: { selections: e.selections, titles: e.services, date: e.dateFrom, start: o?.starts ?? null } };
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border py-3">
      <span className="tabular w-8 shrink-0 text-muted-foreground">{place}</span>
      <span className="min-w-0 flex-1 basis-64">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-bold">{e.client}</span>
          {o && <Badge tone="attention">{t('desk.offer_until', { time: time(o.expiresAt, b.timeZone) })}</Badge>}
        </span>
        <span className="block">
          {e.services.map(pick).join(', ')}
          {e.staff ? ` (${e.staff})` : ''}
        </span>
        <span className="block text-sm text-muted-foreground">
          <WishText value={e} />
        </span>
        {o && <span className="tabular block text-sm font-bold">{t('desk.offered', { date: date(o.starts, b.timeZone), time: time(o.starts, b.timeZone) })}</span>}
      </span>
      {can('visits.write') && (
        <span className={cn('flex flex-wrap gap-2', o && 'w-full sm:w-auto')}>
          {o ? (
            <>
              <Button
                variant="outline"
                className="flex-1 px-3 sm:flex-none sm:px-4"
                busy={act.busy}
                onClick={() => act.run({ path: `/v1/branches/${b.id}/offers/${o.id}/decline` })}
              >
                {t('desk.offer_declined')}
              </Button>
              <Button asChild className="flex-1 px-3 sm:flex-none sm:px-4">
                <Link to="/team/calendar/new" state={booking}>
                  {t('desk.offer_accepted')}
                </Link>
              </Button>
            </>
          ) : (
            <Button variant="outline" onClick={() => setOffering(true)}>
              {t('desk.offer')}
            </Button>
          )}
          <Menu
            trigger={
              <Button variant="ghost" size="icon" aria-label={t('desk.queue_more', { name: e.client })}>
                <Ellipsis aria-hidden />
              </Button>
            }
          >
            {!o && (
              <>
                <MenuItem asChild>
                  <Link to="/team/calendar/new" state={booking}>
                    {t('desk.waitlist_book')}
                  </Link>
                </MenuItem>
                <MenuItem onSelect={() => setChanging(true)}>{t('desk.waitlist_change')}</MenuItem>
              </>
            )}
            <MenuItem onSelect={() => setRemoving(true)}>{t('desk.waitlist_remove')}</MenuItem>
          </Menu>
        </span>
      )}
      <Confirm
        open={removing}
        onOpenChange={setRemoving}
        title={t('desk.waitlist_remove_title', { name: e.client })}
        body={t('desk.waitlist_remove_body')}
        action={t('desk.waitlist_remove')}
        busy={act.busy}
        onConfirm={() => act.run({ path: `/v1/branches/${b.id}/waitlist/${e.id}/close` })}
      />
      {changing && <ChangeEntry entry={e} onClose={() => setChanging(false)} />}
      {offering && <OfferDialog entry={e} onClose={() => setOffering(false)} />}
    </li>
  );
}

const SKIP = ['unreachable', 'does_not_fit', 'agreed_by_phone'] as const;

/** Offer one free time. It is not reserved until the client accepts. */
function OfferDialog({ entry: e, onClose }: { entry: Entry; onClose(): void }) {
  const { t } = useI18n();
  const b = useBranch();
  const today = useToday();
  const [date, setDate] = useState(later(e.dateFrom, today));
  const [start, setStart] = useState<number | null>(null);
  const [skip, setSkip] = useState<(typeof SKIP)[number] | null>(null);
  const [behind, setBehind] = useState(false);
  const times = useQuery({
    queryKey: ['waitlist', b.id, e.id, 'times', date],
    queryFn: () => get<{ slots: Slot[] }>(`/v1/branches/${b.id}/waitlist/${e.id}/times?date=${date}`),
    enabled: Boolean(date),
  });
  const save = useAction({
    refresh: [
      ['waitlist', b.id],
      ['handoffs', b.id],
    ],
    success: 'desk.offer_made',
    onDone: onClose,
  });
  const submit = () =>
    save.runAsync({ path: `/v1/branches/${b.id}/waitlist/${e.id}/offer`, body: { start, version: e.version, skipReason: skip ?? '' } }).catch((x) => {
      if (x instanceof ApiFailure && x.code === 'earlier_in_line') setBehind(true);
      else void times.refetch();
    });
  return (
    <FormSheet
      side="center"
      title={t('desk.offer_title', { name: e.client })}
      description={t('desk.offer_hint')}
      action={t('desk.offer_save')}
      busy={save.busy}
      disabled={!times.data?.slots.length}
      onClose={onClose}
      onSave={submit}
    >
      <Field label={t('common.date')} className="max-w-56">
        <Input
          type="date"
          min={later(e.dateFrom, today)}
          max={e.dateTo}
          value={date}
          onChange={(x) => {
            setDate(x.target.value);
            setStart(null);
          }}
        />
      </Field>
      {times.isPending ? (
        <Loading rows={1} />
      ) : times.error ? (
        <Failed error={times.error} onRetry={() => times.refetch()} />
      ) : times.data?.slots.length ? (
        <Group label={t('desk.free_times')} needed={start === null && t('desk.need_time')}>
          <TimeChoices label={t('desk.free_times')} starts={times.data.slots.map((s) => s.start)} zone={b.timeZone} value={start} onValue={setStart} />
        </Group>
      ) : (
        <Note live>{t('desk.offer_no_times')}</Note>
      )}
      {behind && (
        <div className="grid gap-2">
          <Note tone="attention" live>
            {t('desk.offer_behind')}
          </Note>
          <Choices<(typeof SKIP)[number]>
            label={t('common.reason')}
            value={skip}
            onValue={setSkip}
            needed={!skip && t('common.wrong.choose')}
            options={SKIP.map((s) => ({ value: s, label: t(`desk.offer_skip.${s}`) }))}
          />
        </div>
      )}
    </FormSheet>
  );
}

function Services({ value, onValue, missing }: { value: Selection[]; onValue(v: Selection[]): void; missing: boolean }) {
  const { t } = useI18n();
  return (
    <fieldset id="wait-services" aria-label={t('desk.services')} aria-describedby={missing ? 'wait-services-error' : undefined} className="grid gap-2">
      <ServicePicker value={value} onValue={onValue} />
      {missing && <Missing id="wait-services-error">{t('desk.need_service')}</Missing>}
    </fieldset>
  );
}

/** Other days, hours or services. The turn stays. */
function ChangeEntry({ entry: e, onClose }: { entry: Entry; onClose(): void }) {
  const { t } = useI18n();
  const b = useBranch();
  const today = useToday();
  const catalog = useDeskCatalog();
  const [selections, setSelections] = useState(e.selections);
  const [wish, setWish] = useState<WishValue>({ dateFrom: e.dateFrom, dateTo: e.dateTo, minuteFrom: e.minuteFrom, minuteTo: e.minuteTo, weekdays: e.weekdays });
  const [tried, setTried] = useState(false);
  const save = useAction({ refresh: [['waitlist', b.id]], success: 'desk.waitlist_changed', onDone: onClose });
  const noService = !selectionReady(selections, catalog.data?.services ?? []);
  const mistakes = useMistakes([{ place: 'wait-services', label: t('desk.services'), wrong: noService }, ...wishParts(wish, t)]);
  const send = () => {
    setTried(true);
    if (mistakes.stop()) return;
    save.run({ method: 'PUT', path: `/v1/branches/${b.id}/waitlist/${e.id}`, body: { selections, ...wish, version: e.version } });
  };
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      wide
      title={t('desk.waitlist_change_title', { name: e.client })}
      description={t('desk.waitlist_change_hint')}
      footer={
        <Button type="submit" form="waitlist-change" busy={save.busy} disabled={!catalog.data}>
          {t('common.save')}
        </Button>
      }
    >
      <form id="waitlist-change" className="grid gap-6" noValidate onSubmit={onSubmit(send)}>
        {mistakes.list}
        <Services value={selections} onValue={setSelections} missing={tried && noService} />
        <WishFields value={wish} onValue={setWish} min={[today, e.dateFrom].sort()[0] ?? today} />
      </form>
    </Sheet>
  );
}

function AddEntry({ open, onClose }: { open: boolean; onClose(): void }) {
  const { t, locale } = useI18n();
  const b = useBranch();
  const today = useToday();
  const catalog = useDeskCatalog();
  const [person, setPerson] = useState<Person | null>(null);
  const [selections, setSelections] = useState<Selection[]>([]);
  const [wish, setWish] = useState<WishValue>(() => freshWish(today));
  const [agreed, setAgreed] = useState(false);
  const [tried, setTried] = useState(false);
  const save = useAction({ refresh: [['waitlist', b.id], ...visitLists(b.id)], success: 'desk.waitlist_added', onDone: onClose });
  const noPerson = !personReady(person);
  const noService = !selectionReady(selections, catalog.data?.services ?? []);
  const mistakes = useMistakes([
    { place: 'wait-client', label: t('desk.client'), wrong: noPerson },
    { place: 'wait-services', label: t('desk.services'), wrong: noService },
    ...wishParts(wish, t),
    { place: 'wait-agreed', label: t('account.join_agree'), wrong: !agreed },
  ]);
  const send = () => {
    setTried(true);
    if (mistakes.stop() || !personReady(person)) return;
    save.run({ path: `/v1/branches/${b.id}/waitlist`, body: { ...personBody(person), selections, ...wish, contactOk: true, locale } });
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: start fresh each time the panel opens
  useEffect(() => {
    if (!open) return;
    setPerson(null);
    setSelections([]);
    setWish(freshWish(today));
    setAgreed(false);
    setTried(false);
    mistakes.clear();
  }, [open]);
  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && onClose()}
      wide
      title={t('desk.waitlist_add')}
      footer={
        <Button type="submit" form="waitlist-form" busy={save.busy} disabled={!catalog.data}>
          {t('desk.waitlist_save')}
        </Button>
      }
    >
      <form id="waitlist-form" className="grid gap-6" noValidate onSubmit={onSubmit(send)}>
        {mistakes.list}
        <fieldset id="wait-client" aria-label={t('desk.client')} aria-describedby={tried && noPerson ? 'wait-client-error' : undefined} className="grid gap-2">
          <PersonPicker value={person} onValue={setPerson} contactNeeded />
          {tried && noPerson && <Missing id="wait-client-error">{t('desk.need_client')}</Missing>}
        </fieldset>
        <Services value={selections} onValue={setSelections} missing={tried && noService} />
        <WishFields value={wish} onValue={setWish} min={today} />
        <div id="wait-agreed">
          <Checkbox
            label={t('desk.waitlist_agreed')}
            aria-invalid={tried && !agreed ? true : undefined}
            hint={tried && !agreed ? <span className="font-bold text-destructive">{t('booking.need_terms')}</span> : t('desk.waitlist_agreed_hint')}
            checked={agreed}
            onCheckedChange={(x) => setAgreed(x === true)}
          />
        </div>
      </form>
    </Sheet>
  );
}

const freshWish = (today: string): WishValue => ({ dateFrom: today, dateTo: addDays(today, 6), minuteFrom: 0, minuteTo: 1440, weekdays: [0, 1, 2, 3, 4, 5, 6] });
