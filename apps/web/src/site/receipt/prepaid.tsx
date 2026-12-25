import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { SessionFailed, Spread } from '@/components/page';
import { Button, Empty, Loaded } from '@/components/ui';
import { get } from '@/lib/api';
import { homeZone } from '@/lib/currency';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { EntitlementLists, type Entitlements } from '@/staff/finance/entitled';

/** Packages, membership and credit of the signed-in client. */
export default function MyPrepaid() {
  const { t } = useI18n();
  const { session, loading } = useSession();
  const signedIn = session?.user?.kind === 'client';
  const query = useQuery({ queryKey: ['me', 'prepaid'], queryFn: () => get<Entitlements>('/v1/me/prepaid'), enabled: signedIn });
  return (
    <Spread>
      <PageHeader title={t('fin.my_prepaid')} description={t('fin.my_prepaid_lead')} />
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
        <Loaded query={query}>
          {(d) =>
            d.packages.length + d.memberships.length + d.credits.length === 0 ? (
              <Empty title={t('fin.my_none')}>{t('fin.my_none_hint')}</Empty>
            ) : (
              <EntitlementLists data={d} zone={homeZone()} />
            )
          }
        </Loaded>
      )}
    </Spread>
  );
}
