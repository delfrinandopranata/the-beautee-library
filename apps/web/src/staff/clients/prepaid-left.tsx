import { Link } from 'react-router';
import { Button, Failed } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import type { Entitlements } from '../finance/entitled.tsx';
import { List, Row, Section } from '../stock/parts.tsx';
import { percent, useOutletQuery } from '../till/data.ts';
import { useDay } from './data.ts';

/** What the client has already paid for and can still use, for the question on the phone. Changes are made on the page behind it. */
export function PrepaidLeft({ client }: { client: { id: string; name: string } }) {
  const { t, pick, money, number } = useI18n();
  const day = useDay();
  const q = useOutletQuery<Entitlements>(`prepaid:${client.id}`, `prepaid/${client.id}`, { shown: 50 });
  if (!q.data && q.error) return <Failed className="mb-8" part={t('fin.prepaid')} error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data) return null;
  const now = Date.now() / 1000;
  const until = (at: number | null) => (at ? t('fin.valid_until', { date: day(at) }) : null);
  const packages = q.data.packages
    .filter((p) => p.state !== 'refunded' && p.expiresAt > now && p.visits > p.used)
    .map((p) => ({
      id: p.id,
      title: pick({ id: p.nameId, en: p.nameEn }),
      lines: [
        t('fin.package_left', { left: p.visits - p.used - p.reserved, visits: p.visits }),
        p.reserved > 0 && t('fin.package_reserved', { n: p.reserved }),
        p.state === 'frozen' ? t('fin.paused') : until(p.expiresAt),
      ],
    }));
  const memberships = q.data.memberships
    .filter((m) => m.state === 'frozen' || (m.state === 'active' && m.endsAt > now))
    .map((m) => ({
      id: m.id,
      title: pick({ id: m.nameId, en: m.nameEn }),
      lines: [t('fin.member_gets', { rate: percent(m.discountBps, number) }), m.state === 'frozen' ? t('fin.paused') : until(m.endsAt)],
    }));
  const credits = q.data.credits
    .filter((c) => c.state !== 'closed' && c.balance > 0 && !(c.expiresAt && c.expiresAt <= now))
    .map((c) => ({ id: c.id, title: `${t(`pos.credit_kind.${c.kind}`)}, ${money(c.balance)}`, lines: [c.state === 'frozen' ? t('fin.blocked') : until(c.expiresAt)] }));
  const all = [...packages, ...memberships, ...credits];
  if (all.length === 0) return null;
  return (
    <Section
      title={t('crm.prepaid')}
      action={
        <Button variant="outline" asChild>
          <Link to="/team/prepaid" state={{ client: { id: client.id, name: client.name } }}>
            {t('crm.prepaid_open')}
          </Link>
        </Button>
      }
    >
      <List label={t('crm.prepaid')}>
        {all.map((x) => (
          <Row
            key={x.id}
            title={x.title}
            detail={x.lines.filter(Boolean).map((l) => (
              <span key={String(l)} className="block">
                {l}
              </span>
            ))}
          />
        ))}
      </List>
    </Section>
  );
}
