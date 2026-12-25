import { useQuery } from '@tanstack/react-query';
import { Facts, PartFailed } from '@/components/ui';
import { get } from '@/lib/api';
import { homeZone } from '@/lib/currency';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import type { Wallet } from '../../staff/clients/data.ts';
import { PointsHistory } from '../../staff/clients/points-history.tsx';

interface MyRewards extends Wallet {
  credit: { id: string; kind: 'gift' | 'goodwill' | 'referral'; balance: number; expiresAt: number | null; branch: string; timeZone: string }[];
}

/** Points and credit of a signed-in client. Shows nothing when there is nothing to show. */
export function RewardsCard() {
  const { t, number, money, date } = useI18n();
  const { session } = useSession();
  const q = useQuery({ queryKey: ['my-rewards'], queryFn: () => get<MyRewards>('/v1/me/rewards'), enabled: session?.user?.kind === 'client', retry: false });
  const w = q.data;
  if (!w) return <PartFailed query={q} part={t('crm.my_rewards')} />;
  if (!w.enabled && !w.credit.length && !w.history.length) return null;
  const day = (at: number, zone = homeZone()) => date(at, zone, 'medium');
  return (
    <section className="mt-2">
      <h2 className="mb-2">{t('crm.my_rewards')}</h2>
      <Facts
        items={[
          ...(w.enabled && w.policy
            ? [{ key: 'p', label: t('crm.points_left'), value: t('crm.points_and_worth', { n: number(w.points), amount: money(w.points * w.policy.pointValue) }) }]
            : []),
          ...(w.nextExpiry && w.points > 0 ? [{ key: 'e', label: t('crm.points_next_expiry'), value: day(w.nextExpiry) }] : []),
          ...w.credit.map((c) => ({
            key: c.id,
            label: t(`crm.credit_kind.${c.kind}`),
            value: c.expiresAt
              ? t('crm.credit_until', { amount: money(c.balance), branch: c.branch, date: day(c.expiresAt, c.timeZone) })
              : t('crm.credit_at', { amount: money(c.balance), branch: c.branch }),
          })),
        ]}
      />
      {w.enabled && w.policy && <p className="mt-2 text-muted-foreground">{t('crm.points_how', { amount: money(w.policy.earnPer) })}</p>}
      <PointsHistory history={w.history} day={day} />
    </section>
  );
}
