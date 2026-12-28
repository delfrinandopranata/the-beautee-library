import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { SmallForm } from '@/components/form-sheet';
import { LoadedPage } from '@/components/page';
import { Button, Checkbox, Choices, Confirm, Failed, Note } from '@/components/ui';
import { ApiFailure, get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { LinkNeeded, Page, SignInNeeded, useClient, useLinkToken, WhoIsHere } from './parts.tsx';

interface Offer {
  id: string;
  state: 'open' | 'claimed' | 'declined' | 'expired';
  /** Still in line for other times. */
  waiting: boolean;
  /** A visit for the same services that could move to this time. */
  movable: { visitId: string; version: number; starts: number } | null;
  starts: number;
  ends: number;
  expiresAt: number;
  branch: { name: string; address: string; timeZone: string };
  total: number;
  totalMax: number;
  priceState: 'agreed' | 'estimate';
  lines: { serviceId: string; title: Bilingual; price: number; priceMax: number; options: Bilingual[] }[];
  deposit: number;
  policyId: string | null;
  terms: Bilingual;
}

/** A free time for someone on the waiting list, by private link (/offer#…) or from their account. */
export default function OfferPage() {
  const { t } = useI18n();
  const { offerId } = useParams();
  const link = useLinkToken();
  const { client, unknown } = useClient();
  const byId = Boolean(offerId);
  const q = useQuery({
    queryKey: ['offer', offerId ?? link.token],
    queryFn: () => get<Offer>(offerId ? `/v1/offers/${encodeURIComponent(offerId)}` : '/v1/offer-link'),
    enabled: byId ? client !== null : Boolean(link.token) && link.ready,
    gcTime: 0,
    retry: (n, e) => n < 2 && !(e instanceof ApiFailure && e.status < 500 && e.status > 0),
  });
  if (unknown) return <WhoIsHere title={t('account.offer')} />;
  if (byId && !client) return <SignInNeeded title={t('account.offer')} next={`/offer/${offerId}`} />;
  if (!byId && !link.token) return <LinkNeeded title={t('account.offer')} />;
  return (
    <Page>
      <LoadedPage query={q} title={t('account.offer')}>
        {(o) => <Answer offer={o} onReload={() => void q.refetch()} />}
      </LoadedPage>
    </Page>
  );
}

function Answer({ offer: o, onReload }: { offer: Offer; onReload(): void }) {
  const { client } = useClient();
  const { t, pick, date, time, zone, priceRange, money } = useI18n();
  const navigate = useNavigate();
  const [agreed, setAgreed] = useState(false);
  const [how, setHow] = useState<'move' | 'both'>('move');
  const moving = o.movable !== null && how === 'move' ? o.movable : null;
  const [gone, setGone] = useState(false);
  const over = gone || o.state !== 'open';
  // The answer is given at the end of a long page. What follows is short, so it is brought into view and read out.
  const wasOpen = useRef(!over);
  const outcome = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!over || !wasOpen.current) return;
    wasOpen.current = false;
    window.scrollTo(0, 0);
    outcome.current?.focus({ preventScroll: true });
  }, [over]);
  const z = o.branch.timeZone;
  const accept = useAction<{ taken: true } | { taken: false; visitId: string; token: string }>({
    success: null,
    quiet: true,
    refresh: [['my-waitlist'], ['my-visits'], ['client-visit']],
    onDone: (r) => (r.taken ? setGone(true) : navigate(client ? `/visits/${r.visitId}` : `/visit#${r.token}`, { replace: true, state: { booked: !client } })),
  });
  const decline = useAction({ success: null, quiet: true, refresh: [['my-waitlist']], onDone: onReload });
  if (over) {
    const why = gone ? 'gone' : o.state === 'open' ? 'expired' : o.state;
    return (
      <div ref={outcome} tabIndex={-1} className="outline-none">
        <PageHeader title={t(`account.offer.${why}`)} description={t(why === 'claimed' || o.waiting ? `account.offer.${why}_hint` : 'account.offer.off_list')} />
        {why === 'claimed' && (
          <Button asChild variant="outline">
            <Link to="/visits">{t('account.my_visits')}</Link>
          </Button>
        )}
        {why !== 'claimed' && o.waiting && <Leave offerId={o.id} onLeft={onReload} />}
      </div>
    );
  }
  const terms = pick(o.terms);
  return (
    <>
      <PageHeader title={t('account.offer')} description={t('account.offer_hint', { date: date(o.expiresAt, z), time: time(o.expiresAt, z) })} />
      <div className="grid gap-8">
        <section>
          <p className="font-serif text-3xl font-bold">{date(o.starts, z, 'full')}</p>
          <p className="tabular text-xl">
            {time(o.starts, z)}–{time(o.ends, z)} {zone(z)}
          </p>
          <p className="mt-2 font-bold">{o.branch.name}</p>
          <p>{o.branch.address}</p>
        </section>
        {o.movable && (
          <section className="grid gap-3">
            <h2>{t('account.offer_have')}</h2>
            <p>{t('account.offer_have_hint', { date: date(o.movable.starts, z, 'full'), time: time(o.movable.starts, z) })}</p>
            <Choices<'move' | 'both'>
              label={t('account.offer_have')}
              value={how}
              onValue={setHow}
              options={[
                { value: 'move', label: t('account.offer_move') },
                { value: 'both', label: t('account.offer_both') },
              ]}
            />
          </section>
        )}
        <section>
          <ul className="border-t border-border">
            {o.lines.map((l, n) => (
              <li key={`${l.serviceId}-${String(n)}`} className="flex justify-between gap-4 border-b border-border py-3">
                <span>
                  <span className="block font-bold">{pick(l.title)}</span>
                  {l.options.length > 0 && <span className="block text-muted-foreground">{l.options.map(pick).join(', ')}</span>}
                </span>
                {!moving && <span className="tabular">{priceRange(l.price, l.priceMax)}</span>}
              </li>
            ))}
          </ul>
          {moving ? (
            <p className="pt-3">{t('account.move_price')}</p>
          ) : (
            <p className="flex justify-between gap-4 pt-3 text-lg font-bold">
              <span>{t(o.priceState === 'estimate' ? 'account.estimate' : 'common.total')}</span>
              <span className="tabular">{priceRange(o.total, o.totalMax)}</span>
            </p>
          )}
          {!moving && o.deposit > 0 && (
            <Note tone="attention" className="mt-3">
              {t('account.offer_deposit', { amount: money(o.deposit) })}
            </Note>
          )}
        </section>
        {(accept.error || decline.error) && <Failed error={accept.error ?? decline.error} onRetry={onReload} />}
        <SmallForm
          className="grid gap-4"
          onSave={() =>
            accept.run(
              moving
                ? { path: `/v1/offers/${o.id}/move`, body: { visitId: moving.visitId, version: moving.version } }
                : { path: `/v1/offers/${o.id}/accept`, body: { acceptTotal: o.total, acceptMax: o.totalMax, acceptDeposit: o.deposit, policyId: o.policyId } },
            )
          }
        >
          {!moving && terms && <p className="max-w-prose whitespace-pre-line text-muted-foreground">{terms}</p>}
          {!moving && <Checkbox label={t('account.offer_agree')} needed={!agreed && t('booking.need_terms')} checked={agreed} onCheckedChange={(x) => setAgreed(x === true)} />}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="lg" busy={accept.busy}>
              {t('account.offer_accept')}
            </Button>
            <Button size="lg" variant="outline" busy={decline.busy} onClick={() => decline.run({ path: `/v1/offers/${o.id}/decline` })}>
              {t('account.offer_decline')}
            </Button>
          </div>
          <p className="text-muted-foreground">{t('account.offer_no_promise')}</p>
          <Leave offerId={o.id} onLeft={onReload} />
        </SmallForm>
      </div>
    </>
  );
}

/** Someone without an account has no other page to leave the list from. */
function Leave({ offerId, onLeft }: { offerId: string; onLeft(): void }) {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  const leave = useAction({
    success: 'account.waitlist_left',
    refresh: [['my-waitlist']],
    onDone: () => {
      setAsking(false);
      onLeft();
    },
  });
  return (
    <div>
      <Button variant="link" className="text-left" onClick={() => setAsking(true)}>
        {t('account.waitlist_leave_long')}
      </Button>
      <Confirm
        open={asking}
        onOpenChange={setAsking}
        title={t('account.waitlist_leave_title')}
        body={t('account.waitlist_leave_body')}
        action={t('account.waitlist_leave')}
        busy={leave.busy}
        onConfirm={() => leave.run({ path: `/v1/offers/${offerId}/leave` })}
      />
    </div>
  );
}
