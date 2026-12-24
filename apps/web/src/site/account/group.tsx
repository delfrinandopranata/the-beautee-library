import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '@/components/chrome';
import { Loaded, Note } from '@/components/ui';
import { StateBadge, type VisitState } from '@/components/visits';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { LinkNeeded, Page, useLinkToken } from './parts.tsx';

interface Party {
  name: string;
  payer: string | null;
  branch: string;
  address: string;
  timeZone: string;
  visits: { code: string; state: VisitState; starts: number; ends: number; total: number; totalMax: number; guest: string; items: { title: Bilingual; staff: string | null }[] }[];
  total: number;
  totalMax: number;
}

/** The plan for the person who arranged a group: times, services and charges, nothing private. */
export default function GroupPlanPage() {
  const { t, pick, date, time, zone, priceRange } = useI18n();
  const link = useLinkToken();
  const q = useQuery({ queryKey: ['party-link', link.token], queryFn: () => get<Party>('/v1/party-link'), enabled: Boolean(link.token) && link.ready, gcTime: 0, retry: false });
  if (!link.token) return <LinkNeeded title={t('account.group')} />;
  return (
    <Page>
      <Loaded query={q}>
        {(p) => {
          const first = p.visits[0];
          return (
            <>
              <PageHeader title={p.name} description={first && `${date(first.starts, p.timeZone, 'full')}, ${zone(p.timeZone)}`} />
              <p className="font-bold">{p.branch}</p>
              <p className="mb-6">{p.address}</p>
              <ol className="border-t border-border">
                {p.visits.map((v) => (
                  <li key={v.code} className="grid grid-cols-[4rem_1fr] gap-x-3 border-b border-border py-3">
                    <span className="tabular">
                      <span className="block text-lg font-bold leading-tight">{time(v.starts, p.timeZone)}</span>
                      <span className="block text-sm text-muted-foreground">{time(v.ends, p.timeZone)}</span>
                    </span>
                    <span className="grid gap-0.5">
                      <span className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold">{v.guest}</span>
                        <StateBadge state={v.state} />
                      </span>
                      {v.items.map((i, n) => (
                        <span key={`${v.code}-${String(n)}`}>
                          {pick(i.title)}
                          {i.staff ? ` (${i.staff})` : ''}
                        </span>
                      ))}
                      <span className="tabular text-muted-foreground">{priceRange(v.total, v.totalMax)}</span>
                    </span>
                  </li>
                ))}
              </ol>
              <p className="flex justify-between gap-4 py-4 text-lg font-bold">
                <span>{t('common.total')}</span>
                <span className="tabular">{priceRange(p.total, p.totalMax)}</span>
              </p>
              <p>{p.payer ? t('account.group_payer', { name: p.payer }) : t('account.group_each')}</p>
              <Note className="mt-6">{t('account.group_private')}</Note>
            </>
          );
        }}
      </Loaded>
    </Page>
  );
}
