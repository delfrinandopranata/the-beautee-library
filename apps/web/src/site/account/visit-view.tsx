import { CalendarPlus, Copy, MapPin, Phone, Share2 } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Button, Note } from '@/components/ui';
import { StateBadge, type VisitState } from '@/components/visits';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { bookAgain, openCalendarFile } from './parts.tsx';
import { CancelDialog, MoveVisit } from './visit-change.tsx';

const VisitCare = lazy(() => import('../care/visit-care.tsx').then((m) => ({ default: m.VisitCare })));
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
    starts: number;
    ends: number;
    price: number;
    priceMax: number;
    priceType: string;
  }[];
  total: number;
  totalMax: number;
  priceState: 'agreed' | 'estimate';
  deposit: { required: number; verified: number; claimedAt: number | null };
  policy: { rules: { freeCancelMinutes: number }; terms: Bilingual };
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
  fresh,
  moved = true,
}: {
  visit: ClientVisit;
  token?: string;
  onChanged(): void;
  onToken(token: string): void;
  byLink: boolean;
  /** A link the client still has to keep, after booking or after a move. The page holds it, because a new link reloads the visit. */
  fresh: string;
  moved?: boolean;
}) {
  const { t, pick, date, time, zone, priceRange, money, problem } = useI18n();
  const [dialog, setDialog] = useState<'move' | 'cancel' | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const said = useAction({ success: 'account.deposit_sent_done', onDone: onChanged });
  const z = v.branch.timeZone;
  const waiting = v.state === 'held';
  const over = ['cancelled', 'expired', 'no_show'].includes(v.state);
  const left = Math.max(0, v.deposit.required - v.deposit.verified);
  const cutoff = v.starts - v.policy.rules.freeCancelMinutes * 60;
  const contact = v.branch.whatsapp || v.branch.phone;
  const calendar = async () => {
    setFailed(null);
    try {
      openCalendarFile(await get<{ name: string; ics: string }>(`/v1/visits/${v.id}/calendar`));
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
      />
      <div className="grid gap-8">
        {waiting && v.deposit.required > 0 && (
          <Note tone="attention" title={t('account.deposit_title', { amount: money(left), time: `${date(v.holdExpires ?? 0, z)}, ${time(v.holdExpires ?? 0, z)}` })}>
            <p>{t('account.deposit_hint', { code: v.code })}</p>
            {contact && (
              <p className="mt-2">
                <ContactLink branch={v.branch} />
              </p>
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
        {v.state === 'expired' && v.deposit.claimedAt && <Note tone="attention">{t('account.deposit_late')}</Note>}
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
                <MapPin className="size-5" aria-hidden /> {t('account.map')}
              </a>
            )}
            {contact && <ContactLink branch={v.branch} />}
          </p>
        </section>

        <section>
          <h2 className="mb-2">{t('account.services')}</h2>
          <ul className="border-t border-border">
            {v.items.map((i) => (
              <li key={i.id} className="flex items-start justify-between gap-4 border-b border-border py-3">
                <span>
                  <span className="block font-bold">{pick(i.title)}</span>
                  {i.staff && <span className="block text-muted-foreground">{t('account.with', { staff: i.staff })}</span>}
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
          {v.priceState === 'estimate' && !over && <p className="text-muted-foreground">{t('account.estimate_hint')}</p>}
        </section>

        {failed !== null && (
          <Note tone="destructive" live>
            {problem(failed)}
          </Note>
        )}
        <section className="grid gap-3">
          {v.state === 'confirmed' && (
            <>
              <div className="flex flex-wrap gap-2">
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
              <p className="text-muted-foreground">
                {v.canChange ? t('account.free_until', { date: date(cutoff, z), time: time(cutoff, z) }) : v.canCancel ? t('account.late_now') : t('account.started')}
              </p>
            </>
          )}
          {(over || v.state === 'completed') && (
            <div className="flex flex-wrap gap-2">
              {v.state === 'completed' && (
                <Button asChild variant="outline">
                  <Link to={`/visits/${v.id}/receipt${token && `#${token}`}`}>{t('pos.see_receipt')}</Link>
                </Button>
              )}
              <Button asChild>
                <Link to={bookAgain(v.items)}>{t('account.book_again')}</Link>
              </Button>
            </div>
          )}
        </section>

        {/* Forms, consent, photos and aftercare of this visit. */}
        <Suspense fallback={null}>
          <VisitCare visitId={v.id} />
        </Suspense>
        <Suspense fallback={null}>
          <AfterVisit visitId={v.id} />
        </Suspense>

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
        open={dialog === 'move'}
        onClose={() => setDialog(null)}
        onChanged={onChanged}
        onMoved={(token) => {
          setDialog(null);
          onToken(token);
        }}
      />
      <CancelDialog visit={v} open={dialog === 'cancel'} onClose={() => setDialog(null)} onChanged={onChanged} onMove={() => setDialog('move')} />
    </>
  );
}

function ContactLink({ branch }: { branch: ClientVisit['branch'] }) {
  const { t, dial } = useI18n();
  const wa = dial(branch.whatsapp);
  return (
    <a
      className="inline-flex min-h-11 items-center gap-2 underline underline-offset-4"
      {...(wa ? { href: `https://wa.me/${wa}`, target: '_blank', rel: 'noreferrer' } : { href: `tel:${branch.phone.replace(/[^\d+]/g, '')}` })}
    >
      <Phone className="size-5" aria-hidden /> {t(wa ? 'account.whatsapp' : 'account.phone')}
    </a>
  );
}

/** The only place a guest can take the link along: right after booking, and after a move, which ends the old one. */
function KeepLink({ token, moved }: { token: string; moved: boolean }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const url = `${location.origin}/visit#${token}`;
  const copy = () =>
    navigator.clipboard.writeText(url).then(
      () => setCopied('yes'),
      () => setCopied('no'),
    );
  return (
    <Note tone="success" title={t(moved ? 'account.moved' : 'account.keep_link')} live>
      <p>{t(moved ? 'account.new_link' : 'account.keep_link_hint')}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="outline" onClick={copy}>
          <Copy aria-hidden /> {t(copied === 'yes' ? 'account.link_copied' : moved ? 'account.link_copy' : 'account.link_copy_own')}
        </Button>
        {typeof navigator.share === 'function' && (
          <Button variant="outline" onClick={() => navigator.share({ url }).catch(() => undefined)}>
            <Share2 aria-hidden /> {t('account.link_share')}
          </Button>
        )}
      </div>
      {copied === 'no' && (
        <p className="mt-3 text-sm">
          {t('account.link_copy_failed')} <span className="select-all break-all">{url}</span>
        </p>
      )}
    </Note>
  );
}
