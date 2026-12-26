import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { LoadedPage } from '@/components/page';
import { Button, Checkbox, Failed, Note } from '@/components/ui';
import { ApiFailure, get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { LinkNeeded, Page, SignInNeeded, useClient, useLinkToken, WhoIsHere } from './parts.tsx';

interface Offer {
  id: string;
  state: 'open' | 'claimed' | 'declined' | 'expired';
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
  const [gone, setGone] = useState(false);
  const z = o.branch.timeZone;
  const accept = useAction<{ taken: true } | { taken: false; visitId: string; token: string }>({
    success: null,
    quiet: true,
    refresh: [['my-waitlist'], ['my-visits']],
    onDone: (r) => (r.taken ? setGone(true) : navigate(client ? `/visits/${r.visitId}` : `/visit#${r.token}`, { replace: true, state: { booked: !client } })),
  });
  const decline = useAction({ success: null, quiet: true, refresh: [['my-waitlist']], onDone: onReload });
  if (gone || o.state !== 'open') {
    const why = gone ? 'gone' : o.state === 'open' ? 'expired' : o.state;
    return (
      <>
        <PageHeader title={t(`account.offer.${why}`)} description={t(`account.offer.${why}_hint`)} />
        {why === 'claimed' && (
          <Button asChild variant="outline">
            <Link to="/visits">{t('account.my_visits')}</Link>
          </Button>
        )}
      </>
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
        <section>
          <ul className="border-t border-border">
            {o.lines.map((l, n) => (
              <li key={`${l.serviceId}-${String(n)}`} className="flex justify-between gap-4 border-b border-border py-3">
                <span>
                  <span className="block font-bold">{pick(l.title)}</span>
                  {l.options.length > 0 && <span className="block text-muted-foreground">{l.options.map(pick).join(', ')}</span>}
                </span>
                <span className="tabular">{priceRange(l.price, l.priceMax)}</span>
              </li>
            ))}
          </ul>
          <p className="flex justify-between gap-4 pt-3 text-lg font-bold">
            <span>{t(o.priceState === 'estimate' ? 'account.estimate' : 'common.total')}</span>
            <span className="tabular">{priceRange(o.total, o.totalMax)}</span>
          </p>
          {o.deposit > 0 && (
            <Note tone="attention" className="mt-3">
              {t('account.offer_deposit', { amount: money(o.deposit) })}
            </Note>
          )}
        </section>
        {(accept.error || decline.error) && <Failed error={accept.error ?? decline.error} onRetry={onReload} />}
        <section className="grid gap-4">
          {terms && <p className="max-w-prose whitespace-pre-line text-muted-foreground">{terms}</p>}
          <Checkbox label={t('account.offer_agree')} checked={agreed} onCheckedChange={(x) => setAgreed(x === true)} />
          <div className="flex flex-wrap gap-2">
            <Button
              size="lg"
              disabled={!agreed}
              busy={accept.busy}
              onClick={() =>
                accept.run({ path: `/v1/offers/${o.id}/accept`, body: { acceptTotal: o.total, acceptMax: o.totalMax, acceptDeposit: o.deposit, policyId: o.policyId } })
              }
            >
              {t('account.offer_accept')}
            </Button>
            <Button size="lg" variant="outline" busy={decline.busy} onClick={() => decline.run({ path: `/v1/offers/${o.id}/decline` })}>
              {t('account.offer_decline')}
            </Button>
          </div>
          <p className="text-muted-foreground">{t('account.offer_no_promise')}</p>
        </section>
      </div>
    </>
  );
}
