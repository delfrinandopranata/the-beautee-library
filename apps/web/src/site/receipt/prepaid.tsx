import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { SessionFailed, Spread } from '@/components/page';
import { Button, Empty, Loaded } from '@/components/ui';
import { get } from '@/lib/api';
import { homeZone } from '@/lib/currency';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { ToAccount } from '@/site/account/parts';
import { RewardsCard } from '@/site/review/rewards-card';
import { EntitlementLists, type Entitlements } from '@/staff/finance/entitled';
import { More } from '@/staff/more';
import { longer, useShown } from '@/staff/shown';

/** Packages, membership and credit of the signed-in client. */
export default function MyPrepaid() {
  const { t } = useI18n();
  const { session, loading } = useSession();
  const signedIn = session?.user?.kind === 'client';
  const shown = useShown();
  const query = useQuery({ ...longer(['me', 'prepaid'], shown.n), queryFn: () => get<Entitlements>(`/v1/me/prepaid?shown=${shown.n}`), enabled: signedIn });
  return (
    <Spread>
      <PageHeader title={t('fin.my_prepaid')} description={t('fin.my_prepaid_lead')} back={signedIn && <ToAccount />} />
      {!session && !loading ? (
        <SessionFailed />
      ) : session && !signedIn ? (
        <Empty
          title={t('fin.sign_in_first')}
          action={
            <Button asChild>
              <Link to="/account">{t('site.nav.account')}</Link>
            </Button>
          }
        />
      ) : (
        <>
          <div className="mb-10 empty:hidden">
            <RewardsCard pointsOnly />
          </div>
          <Loaded query={query}>
            {(d) =>
              d.packages.length + d.memberships.length + d.credits.length === 0 ? (
                <Empty title={t('fin.my_none')}>{t('fin.my_none_hint')}</Empty>
              ) : (
                <>
                  <EntitlementLists data={d} zone={homeZone()} book />
                  <More more={d.more} shown={shown} busy={query.isPlaceholderData} />
                </>
              )
            }
          </Loaded>
          <p className="mt-6">
            <Link className="inline-flex min-h-11 items-center underline underline-offset-4" to="/gift">
              {t('fin.gift_title')}
            </Link>
          </p>
        </>
      )}
    </Spread>
  );
}
