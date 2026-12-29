import { CalendarPlus, Copy, MapPin, Phone, Share2 } from 'lucide-react';
import { lazy, type ReactNode, Suspense, useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { NewTab } from '@/components/new-tab';
import { Button, Loading, Note } from '@/components/ui';
import { StateBadge, type VisitState } from '@/components/visits';
import { get } from '@/lib/api';
import { addToCalendar, canShare, copyText, shareLink } from '@/lib/device';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useOnline } from '@/lib/offline';
import { useAction } from '@/lib/use-action';
import { bookAgain } from './parts.tsx';
import { CancelDialog, MoveVisit } from './visit-change.tsx';

// Only a visit that waits for a deposit needs to draw a code.
const DepositWays = lazy(() => import('./deposit-ways.tsx').then((m) => ({ default: m.DepositWays })));
const RunningLate = lazy(() => import('./visit-late.tsx').then((m) => ({ default: m.RunningLate })));
const Coming = lazy(() => import('./visit-coming.tsx').then((m) => ({ default: m.Coming })));
const Found = lazy(() => import('./visit-found.tsx').then((m) => ({ default: m.Found })));
const VisitCare = lazy(() => import('../care/visit-care.tsx').then((m) => ({ default: m.VisitCare })));
const VisitConsents = lazy(() => import('../care/visit-care.tsx').then((m) => ({ default: m.VisitConsents })));
const AfterVisit = lazy(() => import('../review/after-visit.tsx').then((m) => ({ default: m.AfterVisit })));

export interface ClientVisit {
  id: string;
  code: string;
  state: VisitState;
  version: number;
  starts: number;
  ends: number;
  holdExpires: number | null;
  branch: { id: string; slug: string; name: string; timeZone: string; address: string; mapUrl: string; phone: string; whatsapp: string };
  items: {
    id: string;
    serviceId: string;
    title: Bilingual;
    staff: string | null;
    staffId: string | null;
    chosen: boolean;
    optionIds: string[];
    starts: number;
    ends: number;
    price: number;
    priceMax: number;
    priceType: string;
    pack: { nameId: string; nameEn: string; reserved: boolean } | null;
  }[];
  total: number;
  totalMax: number;
  priceState: 'agreed' | 'estimate';
  deposit: {
    required: number;
    verified: number;
    claimedAt: number | null;
    ways: { qris: string; qrisName: string; bank: string } | null;
    /** What became of a deposit that was not used. */
    back: { returning: number; returned: number; kept: number; undecided: number } | null;
  };
  policy: { rules: { freeCancelMinutes: number }; terms: Bilingual };
  coming: { asked: boolean; saidAt: number | null };
  found: { asked: boolean };
  late: { choices: number[]; expectedAt: number | null };
  canChange: boolean;
  canCancel: boolean;
  cancellation: { late: boolean; fee: number; refundable: number; withheld: number };
}

const TITLE = {
  confirmed: 'account.visit.confirmed',
  arrived: 'account.visit.arrived',
  in_service: 'account.visit.in_service',
  completed: 'account.visit.completed',
  cancelled: 'account.visit.cancelled',
  expired: 'account.visit.expired',
  no_show: 'account.visit.no_show',
} as const;

/** Everything a client can see and do about one visit, by private link or from their account. */
export function VisitView({
  visit: v,
  token = '',
  onChanged,
  onToken,
  byLink,
  back,
  fresh,
  moved = true,
}: {
  visit: ClientVisit;
  token?: string;
  onChanged(): void;
  onToken(token: string): void;
  byLink: boolean;
  back?: ReactNode;
  /** A link the client still has to keep, after booking or after a move. The page holds it, because a new link reloads the visit. */
  fresh: string;
  moved?: boolean;
}) {
  const { t, pick, date, time, zone, priceRange, money, problem } = useI18n();
  // These windows name the current time, so they close with the page when the connection goes.
  const online = useOnline();
  const [dialog, setDialog] = useState<'move' | 'cancel' | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const said = useAction({ success: 'account.deposit_sent_done', onDone: onChanged });
  const [saved, setSaved] = useState<'sent' | 'refused' | null>(null);
  const [copied, setCopied] = useState<boolean | null>(null);
  const z = v.branch.timeZone;
  const waiting = v.state === 'held';
  const over = ['cancelled', 'expired', 'no_show'].includes(v.state);
  const done = v.state === 'completed';
  const left = Math.max(0, v.deposit.required - v.deposit.verified);
  const covered = v.items.filter((i) => i.pack);
  const rest = (total: number, of: 'price' | 'priceMax') => Math.max(0, total - covered.reduce((a, i) => a + i[of], 0) - v.deposit.verified);
  const cutoff = v.starts - v.policy.rules.freeCancelMinutes * 60;
  const contact = v.branch.whatsapp || v.branch.phone;
  const details = [
    `The Beautee Library ${v.branch.name}`,
    `${date(v.starts, z, 'full')}, ${time(v.starts, z)}–${time(v.ends, z)} ${zone(z)}`,
    v.branch.address,
    t('account.code', { code: v.code }),
  ]
    .filter(Boolean)
    .join('\n');
  const calendar = async () => {
    setFailed(null);
    setCopied(null);
    try {
      setSaved(addToCalendar(await get<{ name: string; ics: string }>(`/v1/visits/${v.id}/calendar`)) ? 'sent' : 'refused');
    } catch (e) {
      setFailed(e);
    }
  };
  return (
    <>
      <PageHeader
        title={v.state === 'held' ? t(v.deposit.required ? 'account.visit.deposit' : 'account.visit.held') : t(TITLE[v.state])}
        description={<span className="tabular">{t('account.code', { code: v.code })}</span>}
        actions={<StateBadge state={v.state} deposit={v.deposit.required > 0} />}
        back={back}
      />
      <div className="grid gap-8">
        {waiting && v.deposit.required > 0 && (
          <Note tone="attention" title={t('account.deposit_title', { amount: money(left), time: `${date(v.holdExpires ?? 0, z)}, ${time(v.holdExpires ?? 0, z)}` })}>
            <p>{t(v.deposit.ways ? 'account.deposit_pay_hint' : 'account.deposit_hint', { code: v.code })}</p>
            {contact && (
              <p className="mt-2">
                <ContactLink branch={v.branch} code={v.code} />
              </p>
            )}
            {v.deposit.ways && !v.deposit.claimedAt && (
              <Suspense fallback={<Loading rows={2} />}>
                <DepositWays ways={v.deposit.ways} amount={left} />
              </Suspense>
            )}
            {v.deposit.claimedAt ? (
              <p className="mt-2 font-bold">{t('account.deposit_claimed', { time: time(v.deposit.claimedAt, z) })}</p>
            ) : (
              <Button variant="outline" className="mt-3" busy={said.busy} onClick={() => said.run({ path: `/v1/bookings/${v.id}/deposit-claim` })}>
                {t('account.deposit_sent')}
              </Button>
            )}
          </Note>
        )}
        {waiting && v.canCancel && (
          <Button variant="outline" className="justify-self-start" onClick={() => setDialog('cancel')}>
            {t('account.release')}
          </Button>
        )}
        {v.state === 'expired' && v.deposit.claimedAt && <Note tone="attention">{t('account.deposit_late')}</Note>}
        {v.deposit.back && <DepositBack back={v.deposit.back} />}
        {fresh && <KeepLink token={fresh} moved={moved} />}
        <section className={over ? 'grid gap-1 text-muted-foreground' : 'grid gap-1'}>
          <p className={over ? 'font-serif text-3xl font-bold line-through decoration-2' : 'font-serif text-3xl font-bold'}>{date(v.starts, z, 'full')}</p>
          <p className="tabular text-xl">
            {time(v.starts, z)}–{time(v.ends, z)} {zone(z)}
          </p>
          <p className="mt-2 font-bold">{v.branch.name}</p>
          {v.branch.address && <p>{v.branch.address}</p>}
          <p className="flex flex-wrap gap-x-5">
            {v.branch.mapUrl && (
              <a className="inline-flex min-h-11 items-center gap-2 underline underline-offset-4" href={v.branch.mapUrl} target="_blank" rel="noreferrer">
                <MapPin className="size-5" aria-hidden /> {t('account.map')} <NewTab />
              </a>
            )}
            {contact && <ContactLink branch={v.branch} code={v.code} />}
          </p>
        </section>

        {v.coming.asked && (
          <Suspense fallback={null}>
            <Coming visit={v} onChanged={onChanged} />
          </Suspense>
        )}
        {(v.late.expectedAt !== null || v.late.choices.length > 0) && (
          <Suspense fallback={null}>
            <RunningLate visit={v} onChanged={onChanged} />
          </Suspense>
        )}

        <section>
          <h2 className="mb-2">{t('account.services')}</h2>
          <ul className="border-t border-border">
            {v.items.map((i) => (
              <li key={i.id} className="flex items-start justify-between gap-4 border-b border-border py-3">
                <span>
                  <span className="block font-bold">{pick(i.title)}</span>
                  {i.staff && <span className="block text-muted-foreground">{t('account.with', { staff: i.staff })}</span>}
                  {i.pack && <span className="block">{t('account.pack_pays', { name: pick({ id: i.pack.nameId, en: i.pack.nameEn }) })}</span>}
                </span>
                <span className="tabular shrink-0">{priceRange(i.price, i.priceMax)}</span>
              </li>
            ))}
          </ul>
          <p className="flex justify-between gap-4 pt-3 text-lg font-bold">
            <span>{t(v.priceState === 'estimate' ? 'account.estimate' : 'common.total')}</span>
            <span className="tabular">{priceRange(v.total, v.totalMax)}</span>
          </p>
          {v.deposit.verified > 0 && <p className="text-muted-foreground">{t('account.deposit_received', { amount: money(v.deposit.verified) })}</p>}
          {covered.length > 0 && !over && !done && (
            <p className="flex justify-between gap-4 font-bold">
              <span>{t('account.pack_rest')}</span>
              <span className="tabular shrink-0">{priceRange(rest(v.total, 'price'), rest(v.totalMax, 'priceMax'))}</span>
            </p>
          )}
          {v.priceState === 'estimate' && !over && <p className="text-muted-foreground">{t('account.estimate_hint')}</p>}
        </section>
        {v.found.asked && (
          <Suspense fallback={null}>
            <Found visit={v} onChanged={onChanged} />
          </Suspense>
        )}

        {failed !== null && (
          <Note tone="destructive" live>
            {problem(failed)}
          </Note>
        )}
        <section className="grid gap-3">
          {v.state === 'confirmed' && (
            <>
              <div className="flex flex-wrap gap-2 *:grow sm:*:grow-0">
                {v.canChange && <Button onClick={() => setDialog('move')}>{t('account.move')}</Button>}
                <Button variant="outline" onClick={calendar}>
                  <CalendarPlus aria-hidden /> {t('account.calendar')}
                </Button>
                {v.canCancel && (
                  <Button variant="outline" onClick={() => setDialog('cancel')}>
                    {t('account.cancel')}
                  </Button>
                )}
              </div>
              {saved && (
                <Note
                  live
                  title={t(saved === 'sent' ? 'account.calendar_sent' : 'account.calendar_refused')}
                  action={
                    <Button variant="outline" onClick={async () => setCopied(await copyText(details))}>
                      {t(copied ? 'account.details_copied' : 'account.details_copy')}
                    </Button>
                  }
                >
                  <p>{t(saved === 'sent' ? 'account.calendar_sent_hint' : 'account.calendar_refused_hint')}</p>
                  {(saved === 'refused' || copied === false) && <p className="mt-2 select-all whitespace-pre-line">{details}</p>}
                </Note>
              )}
              <p className="text-muted-foreground">
                {v.canChange ? t('account.free_until', { date: date(cutoff, z), time: time(cutoff, z) }) : v.canCancel ? t('account.late_now') : t('account.started')}
              </p>
              {!v.canChange && contact && <ContactLink branch={v.branch} code={v.code} />}
            </>
          )}
          {(over || done) && (
            <div className="flex flex-wrap gap-2 *:grow sm:*:grow-0">
              {done && (
                <Button asChild variant="outline">
                  <Link to={`/visits/${v.id}/receipt${token && `#${token}`}`}>{t('pos.see_receipt')}</Link>
                </Button>
              )}
              <Button asChild>
                <Link to={bookAgain(v.branch.slug, v.items)}>{t('account.book_again')}</Link>
              </Button>
            </div>
          )}
        </section>

        {/* Forms, consent, photos and aftercare of this visit. Once it is over, the review comes before the permissions. */}
        <Suspense fallback={null}>
          <VisitCare visitId={v.id} consents={!done} />
        </Suspense>
        <Suspense fallback={null}>
          <AfterVisit visitId={v.id} />
        </Suspense>
        {done && (
          <Suspense fallback={null}>
            <VisitConsents visitId={v.id} />
          </Suspense>
        )}

        {pick(v.policy.terms) && (
          <details>
            <summary className="inline-flex min-h-11 items-center font-bold underline underline-offset-4">{t('account.terms')}</summary>
            <p className="mt-2 max-w-prose whitespace-pre-line">{pick(v.policy.terms)}</p>
          </details>
        )}
        {byLink && !over && <p className="border-t border-border pt-4 text-muted-foreground">{t('account.link_private')}</p>}
      </div>
      <MoveVisit
        visit={v}
        open={dialog === 'move' && online}
        onClose={() => setDialog(null)}
        onChanged={onChanged}
        onMoved={(token) => {
          setDialog(null);
          onToken(token);
        }}
      />
      <CancelDialog visit={v} open={dialog === 'cancel' && online} onClose={() => setDialog(null)} onChanged={onChanged} onMove={() => setDialog('move')} />
    </>
  );
}

/** The message starts with the code, so the salon knows which visit it is about. */
function ContactLink({ branch, code }: { branch: ClientVisit['branch']; code: string }) {
  const { t, dial } = useI18n();
  const wa = dial(branch.whatsapp);
  return (
    <a
      className="inline-flex min-h-11 items-center gap-2 underline underline-offset-4"
      {...(wa
        ? { href: `https://wa.me/${wa}?text=${encodeURIComponent(t('account.contact_text', { code }))}`, target: '_blank', rel: 'noreferrer' }
        : { href: `tel:${branch.phone.replace(/[^\d+]/g, '')}` })}
    >
      <Phone className="size-5" aria-hidden /> {t(wa ? 'account.whatsapp' : 'account.phone')}
    </a>
  );
}

/** The only place a guest can take the link along: right after booking, and after a move, which ends the old one. */
function KeepLink({ token, moved }: { token: string; moved: boolean }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState<boolean | null>(null);
  const url = `${location.origin}/visit#${token}`;
  const copy = async () => setCopied(await copyText(url));
  // A refused share menu still leaves the link on the clipboard.
  const share = async () => {
    if ((await shareLink(url)) === 'refused') await copy();
  };
  return (
    <Note tone="success" title={t(moved ? 'account.moved' : 'account.keep_link')} live>
      <p>{t(moved ? 'account.new_link' : 'account.keep_link_hint')}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="outline" onClick={copy}>
          <Copy aria-hidden /> {t(copied ? 'account.link_copied' : moved ? 'account.link_copy' : 'account.link_copy_own')}
        </Button>
        {canShare() && (
          <Button variant="outline" onClick={share}>
            <Share2 aria-hidden /> {t('account.link_share')}
          </Button>
        )}
      </div>
      {copied === false && (
        <p className="mt-3 text-sm">
          {t('account.link_copy_failed')} <span className="select-all break-all">{url}</span>
        </p>
      )}
    </Note>
  );
}

/** After a visit fell through, the first question is where the deposit went. */
function DepositBack({ back }: { back: NonNullable<ClientVisit['deposit']['back']> }) {
  const { t, money } = useI18n();
  const parts = (['returning', 'returned', 'undecided', 'kept'] as const).filter((k) => back[k] > 0);
  if (!parts.length) return null;
  return (
    <Note tone={parts.every((k) => k === 'returned') ? 'success' : 'info'} title={t('account.deposit_back')}>
      {parts.map((k) => (
        <p key={k}>{t(`account.deposit_back.${k}`, { amount: money(back[k]) })}</p>
      ))}
    </Note>
  );
}
