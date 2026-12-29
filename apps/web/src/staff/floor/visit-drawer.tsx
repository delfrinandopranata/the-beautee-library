import { ArrowRightLeft, CalendarPlus, Ellipsis, HeartHandshake, KeyRound, Link2, ReceiptText, UserRound, UserRoundX, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Button, Facts, Field, Input, Loaded, Menu, MenuItem, Note, Sheet } from '@/components/ui';
import { StateBadge } from '@/components/visits';
import { type MessageKey, useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { contactLink, PhoneLinks } from '../phone-links.tsx';
import { bookNext, roomInParty, useCalendar, useDeskVisit, useParty, useToday, type VisitDetail, visitLists } from './data.ts';
import { onSubmit } from './lookup.tsx';
import { MoveDialog } from './move.tsx';
import { CancelTogether, SeriesPanel } from './series.tsx';
import { CloseDialog, CodeDialog, FormsLine, LinkDialog, useCheckIn, type Verified } from './visit-actions.tsx';
import { VisitPreferences } from './visit-preferences.tsx';

/** Where a visit was dropped. */
export interface Wish {
  start: number;
  staffId?: string;
  fromStaffId?: string | null;
  unitId?: string;
}

export function VisitDrawer({ visitId, wish, onClose }: { visitId: string | null; wish: Wish | null; onClose(): void }) {
  const { t } = useI18n();
  const q = useDeskVisit(visitId);
  const v = q.data;
  return (
    <Sheet
      open={visitId !== null}
      onOpenChange={(o) => !o && onClose()}
      title={v ? (v.client?.name ?? t('desk.no_name')) : t('desk.visit')}
      description={v ? <span className="tabular">{t('desk.booking_code', { code: v.code })}</span> : undefined}
    >
      <Loaded query={q}>{(d) => <Visit key={d.id} visit={d} wish={wish} />}</Loaded>
    </Sheet>
  );
}

function Visit({ visit: v, wish }: { visit: VisitDetail; wish: Wish | null }) {
  const { t, pick, date, time, priceRange, money } = useI18n();
  const b = useBranch();
  const { can } = useSession();
  const today = useToday();
  const zone = b.timeZone;
  const calendar = useCalendar(today, 1);
  const checkIn = useCheckIn();
  const [dialog, setDialog] = useState<'move' | 'client' | 'no_show' | 'link' | 'code' | null>(null);
  useEffect(() => {
    if (wish) setDialog('move');
  }, [wish]);
  const queries = useDeskVisit(v.id);
  const reload = () => queries.refetch();
  const close = () => setDialog(null);
  const write = can('visits.write');
  const now = Date.now() / 1000;
  const movable = write && v.state === 'confirmed';
  const closable = write && ['confirmed', 'arrived', 'held'].includes(v.state);
  const sameDay = date(v.starts, zone) === date(now, zone);
  return (
    <div className="grid gap-6">
      <div className="grid gap-3">
        {/* The menu has a place of its own. Among the buttons it could end up alone on a line. */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-h-11 min-w-0 flex-wrap items-center gap-2">
            <StateBadge state={v.state} deposit={v.deposit.required > 0} />
            {['confirmed', 'arrived'].includes(v.state) && <FormsLine readiness={v.readiness} />}
          </div>
          {write && (
            <Menu
              trigger={
                <Button variant="outline" size="icon" aria-label={t('desk.more')}>
                  <Ellipsis aria-hidden />
                </Button>
              }
            >
              {!['cancelled', 'expired', 'no_show'].includes(v.state) && (
                <MenuItem onSelect={() => setDialog('link')}>
                  <Link2 aria-hidden /> {t('desk.link')}
                </MenuItem>
              )}
              {v.client && can('clients.write') && (
                <MenuItem onSelect={() => setDialog('code')}>
                  <KeyRound aria-hidden /> {t(v.client.account ? 'desk.code_reset' : 'desk.code_link')}
                </MenuItem>
              )}
              {v.state === 'confirmed' && v.starts < now && (
                <MenuItem onSelect={() => setDialog('no_show')}>
                  <UserRoundX aria-hidden /> {t('desk.no_show')}
                </MenuItem>
              )}
              {closable && (
                <MenuItem onSelect={() => setDialog('client')}>
                  <XCircle aria-hidden /> {t('desk.cancel')}
                </MenuItem>
              )}
            </Menu>
          )}
        </div>
        <p className="text-xl">
          {date(v.starts, zone)},{' '}
          <span className="tabular font-bold">
            {time(v.starts, zone)}–{time(v.ends, zone)}
          </span>
        </p>
        {v.state === 'held' && v.holdExpires && (
          <Note tone="attention">{t(v.deposit.required ? 'desk.held_deposit' : 'desk.held', { time: time(v.holdExpires, zone), amount: money(v.deposit.required) })}</Note>
        )}
        {v.coming.saidAt && !v.late.expectedAt && <p className="text-muted-foreground">{t('desk.coming')}</p>}
        {v.late.expectedAt && <Note tone="attention">{t('desk.expected_at', { time: time(v.late.expectedAt, zone) })}</Note>}
        {v.leftBehind.length > 0 && (
          <Note
            tone="attention"
            title={t('desk.found_waits')}
            action={
              <Button asChild variant="outline">
                <Link to="/team/found">{t('desk.found_open')}</Link>
              </Button>
            }
          >
            <ul>
              {v.leftBehind.map((f) => (
                <li key={f.id} className="break-words">
                  {f.place ? t('desk.found_line', { what: f.what, place: f.place }) : f.what}
                </li>
              ))}
            </ul>
          </Note>
        )}
        {v.attention.map((a) => (
          <Flag key={a.id} id={a.id} reason={a.reason} />
        ))}
        <div className="flex flex-wrap gap-2 empty:hidden">
          {write && v.state === 'confirmed' && sameDay && <Button onClick={() => checkIn.ask(v.id, v.client?.name ?? v.code)}>{t('desk.check_in')}</Button>}
          {can('pos.sell') && ['arrived', 'in_service', 'completed'].includes(v.state) && (
            <Button asChild variant={v.state === 'completed' ? 'default' : 'outline'}>
              <Link to={`/team/till?visit=${v.id}`}>
                <ReceiptText aria-hidden /> {t('desk.open_till')}
              </Link>
            </Button>
          )}
          {(can('care.read') || can('stages.work') || can('stages.supervise')) && !['held', 'cancelled', 'expired', 'no_show'].includes(v.state) && (
            <Button asChild variant="outline">
              <Link to={`/team/care/${v.id}`}>
                <HeartHandshake aria-hidden /> {t('desk.open_care')}
              </Link>
            </Button>
          )}
          {write && v.client && ['in_service', 'completed', 'cancelled', 'no_show', 'expired'].includes(v.state) && (
            <Button asChild variant="outline">
              <Link to={bookNext(v.id)}>
                <CalendarPlus aria-hidden /> {t('desk.next_visit')}
              </Link>
            </Button>
          )}
          {movable && (
            <Button variant="outline" onClick={() => setDialog('move')}>
              <ArrowRightLeft aria-hidden /> {t('desk.move')}
            </Button>
          )}
        </div>
      </div>

      {v.cancelWhy && <Note>{t('desk.cancelled_why', { why: t(`account.why.${v.cancelWhy}`) })}</Note>}

      <section className="grid gap-2">
        <h3>{t('desk.services')}</h3>
        <ul>
          {v.items.map((i) => (
            <li key={i.id} className="flex items-start justify-between gap-4 border-b border-border py-2 last:border-0">
              <span>
                <span className="block font-bold">{pick(i.title)}</span>
                <span className="tabular block text-sm text-muted-foreground">{t('desk.at_with', { time: time(i.starts, zone), staff: i.staff ?? t('desk.anyone') })}</span>
              </span>
              <span className="tabular shrink-0">{priceRange(i.price, i.priceMax)}</span>
            </li>
          ))}
        </ul>
        <p className="flex justify-between gap-4 font-bold">
          <span>{t(v.priceState === 'estimate' ? 'desk.estimate_total' : 'common.total')}</span>
          <span className="tabular">{priceRange(v.total, v.totalMax)}</span>
        </p>
        {v.deposit.required > 0 && <p className="text-muted-foreground">{t('desk.deposit_line', { required: money(v.deposit.required), received: money(v.deposit.verified) })}</p>}
        {v.units.length > 0 && (
          <p className="text-muted-foreground">
            {t('desk.places', {
              list: v.units
                .filter((u) => u.kind !== 'person')
                .map((u) => u.name)
                .join(', '),
            })}
          </p>
        )}
        {v.requestNote && (
          <Note title={t('desk.request_note')}>
            <span className="whitespace-pre-line">{v.requestNote}</span>
          </Note>
        )}
      </section>

      {v.client && (
        <section className="grid gap-2">
          <h3>{t('desk.client')}</h3>
          <div className="flex flex-wrap gap-x-5">
            {v.client.phone ? <PhoneLinks phone={v.client.phone} /> : <p className="self-center text-muted-foreground">{t('desk.no_phone')}</p>}
            {can('clients.read') && (
              <Link className={contactLink} to={`/team/clients/${v.client.id}`}>
                <UserRound className="size-5" aria-hidden /> {t('desk.open_client')}
              </Link>
            )}
          </div>
          <Facts
            items={[
              { key: 'contact', label: t('desk.contact_by'), value: t(`desk.contact.${v.client.contact}` as 'desk.contact.whatsapp') },
              { key: 'source', label: t('desk.source'), value: t(`desk.source.${v.source}` as 'desk.source.online') },
            ]}
          />
          <VisitPreferences visitId={v.id} editable={can('clients.write') && !['cancelled', 'expired', 'no_show'].includes(v.state)} />
        </section>
      )}

      {v.seriesId && <SeriesPanel seriesId={v.seriesId} visit={v} />}
      {v.partyId && <PartyPanel partyId={v.partyId} visitId={v.id} />}
      <History visit={v} />

      <MoveDialog visit={v} calendar={calendar} open={dialog === 'move'} wish={wish} onClose={close} onStale={reload} />
      {checkIn.dialog}
      <CloseDialog visit={v} reason={dialog === 'client' || dialog === 'no_show' ? dialog : null} onClose={close} onStale={reload} />
      <LinkDialog visit={v} open={dialog === 'link'} onClose={close} />
      {v.client && <CodeDialog client={v.client} open={dialog === 'code'} onClose={close} />}
    </div>
  );
}

/** A flagged visit is moved, cancelled, or kept with a note by a manager. */
function Flag({ id, reason }: { id: string; reason: string }) {
  const { t } = useI18n();
  const b = useBranch();
  const { can } = useSession();
  const [note, setNote] = useState('');
  const [open, setOpen] = useState(false);
  const keep = useAction({ refresh: visitLists(b.id), success: 'desk.kept' });
  return (
    <Note tone="attention" title={t(`desk.attention.${reason}` as MessageKey)}>
      <p>{t('desk.flag_hint')}</p>
      {can('visits.override') &&
        (open ? (
          <form className="mt-3 grid gap-3" onSubmit={onSubmit(() => keep.run({ path: `/v1/branches/${b.id}/interventions/${id}/resolve`, body: { note: note.trim() } }))}>
            <Field label={t('desk.keep_note')}>
              <Input required maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
            <div>
              <Button type="submit" variant="outline" busy={keep.busy}>
                {t('desk.keep_save')}
              </Button>
            </div>
          </form>
        ) : (
          <Button variant="outline" className="mt-3" onClick={() => setOpen(true)}>
            {t('desk.keep_as_is')}
          </Button>
        ))}
    </Note>
  );
}

const HISTORY = [
  'held',
  'confirmed',
  'moved',
  'arrived',
  'started',
  'completed',
  'cancelled',
  'no_show',
  'expired',
  'extended',
  'handed_off',
  'form_submitted',
  'offer_made',
  'offer_accepted',
  'offer_declined',
  'start_override',
  'redo_booked',
  'fee_waived',
  'fee_kept',
  'late',
  'on_time',
  'coming',
] as const;

function History({ visit: v }: { visit: VisitDetail }) {
  const { t, date, time } = useI18n();
  const { timeZone } = useBranch();
  return (
    <details>
      <summary className="inline-flex min-h-11 items-center font-bold underline underline-offset-4">{t('desk.history')}</summary>
      <ol className="mt-1 grid gap-3 border-l-2 border-border pl-4">
        {v.history.map((e, n) => {
          const kind = HISTORY.find((k) => k === e.kind);
          const { fromStarts, toStarts, reason, verified, expected } = e.detail as {
            expected?: number | null;
            fromStarts?: number;
            toStarts?: number;
            reason?: string;
            verified?: Verified;
          };
          return (
            <li key={`${e.at}-${String(n)}`}>
              <p className="font-bold">{t(kind ? `desk.history.${kind}` : 'desk.history.other')}</p>
              {fromStarts && toStarts && (
                <p className="tabular">
                  {t('desk.history.from_to', {
                    from: `${date(fromStarts, timeZone, 'short')} ${time(fromStarts, timeZone)}`,
                    to: `${date(toStarts, timeZone, 'short')} ${time(toStarts, timeZone)}`,
                  })}
                </p>
              )}
              {kind === 'late' && expected && <p className="tabular">{t('desk.expected_at', { time: time(expected, timeZone) })}</p>}
              {kind === 'arrived' && verified && <p>{t(`desk.verified.${verified}`)}</p>}
              {kind === 'moved' && reason && <p>{reason === 'client' ? t('desk.history.by_client') : reason}</p>}
              <p className="tabular text-sm text-muted-foreground">
                {date(e.at, timeZone, 'short')} {time(e.at, timeZone)}
                {e.actor ? `, ${e.actor}` : ''}
              </p>
            </li>
          );
        })}
      </ol>
    </details>
  );
}

function PartyPanel({ partyId, visitId }: { partyId: string; visitId: string }) {
  const { t, time, priceRange } = useI18n();
  const b = useBranch();
  const { can } = useSession();
  const today = useToday();
  const q = useParty(partyId);
  const [ending, setEnding] = useState(false);
  return (
    <section className="grid gap-2">
      <h3>{t('desk.group')}</h3>
      <Loaded query={q} rows={2}>
        {(p) => (
          <>
            <p>{p.payer ? t('desk.group_payer', { name: p.name, payer: p.payer }) : t('desk.group_each', { name: p.name })}</p>
            <ul>
              {p.visits.map((x) => (
                <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2 last:border-0">
                  <span className={x.id === visitId ? 'font-bold' : ''}>
                    <span className="tabular">{time(x.starts, b.timeZone)}</span> {x.guest}
                  </span>
                  <StateBadge state={x.state} />
                </li>
              ))}
            </ul>
            <p className="flex justify-between gap-4 font-bold">
              <span>{t('common.total')}</span>
              <span className="tabular">{priceRange(p.total, p.totalMax)}</span>
            </p>
            {can('visits.write') && (
              <div className="flex flex-wrap gap-2">
                {roomInParty(p, today, b.timeZone) > 0 && (
                  <Button variant="outline" asChild>
                    <Link to={`/team/calendar/group?party=${p.id}`}>{t('desk.guest_add')}</Link>
                  </Button>
                )}
                {p.endings.length > 1 && (
                  <Button variant="outline" onClick={() => setEnding(true)}>
                    {t('desk.group_cancel')}
                  </Button>
                )}
              </div>
            )}
            {ending && (
              <CancelTogether
                title={t('desk.group_cancel')}
                hint={t('desk.group_cancel_hint', { count: p.endings.length })}
                visits={p.endings.map((e) => {
                  const v = p.visits.find((x) => x.id === e.id);
                  return { ...e, label: v ? `${time(v.starts, b.timeZone)} ${v.guest}` : '' };
                })}
                salonWaits={p.salonWaits}
                path={`/v1/branches/${b.id}/parties/${p.id}/cancel`}
                body={{ visits: p.endings.map((e) => e.id) }}
                onClose={() => setEnding(false)}
                onReload={() => q.refetch()}
              />
            )}
          </>
        )}
      </Loaded>
    </section>
  );
}
