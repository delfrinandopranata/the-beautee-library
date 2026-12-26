import { useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { Empty, Loaded } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { More } from '../more.tsx';
import { useShown } from '../shown.ts';
import { Section } from '../stock/parts.tsx';
import { useOutletQuery } from '../till/data.ts';
import { Parts, PeriodBadge, type PeriodState } from './payouts.tsx';
import { type EarningEntry, Entries, StatementSheet } from './statement.tsx';

interface Mine {
  linked: boolean;
  open: { commission: number; adjustments: number; tips: number; total: number } | null;
  entries: EarningEntry[];
  statements: { id: string; periodId: string; dateFrom: string; dateTo: string; state: PeriodState; total: number }[];
  more: { entries: boolean; statements: boolean };
}

/** Only ever the signed-in person's own amounts. */
export default function MyEarnings() {
  const { t, money, localDate } = useI18n();
  const shown = useShown();
  const query = useOutletQuery<Mine>('my-earnings', 'my-earnings', { shown: shown.n });
  const [open, setOpen] = useState<Mine['statements'][number] | null>(null);
  return (
    <>
      <PageHeader title={t('fin.mine')} description={t('fin.mine_lead')} />
      <Loaded query={query}>
        {(d) =>
          !d.linked ? (
            <Empty title={t('fin.not_linked')}>{t('fin.not_linked_hint')}</Empty>
          ) : (
            <>
              <Section title={t('fin.since_last')}>
                <p className="tabular font-serif text-4xl font-bold">{(d.open?.total ?? 0) < 0 ? `−${money(-(d.open?.total ?? 0))}` : money(d.open?.total ?? 0)}</p>
                {d.open && (
                  <p className="mb-4 mt-1 text-muted-foreground">
                    <Parts {...d.open} />
                  </p>
                )}
                {d.entries.length > 0 ? <Entries entries={d.entries} /> : <p>{t('fin.no_earnings_mine')}</p>}
                <More more={d.more.entries} shown={shown} busy={query.isPlaceholderData} />
              </Section>
              {d.statements.length > 0 && (
                <Section title={t('fin.my_statements')}>
                  <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
                    {d.statements.map((s) => (
                      <li key={s.id}>
                        <button
                          type="button"
                          className="flex min-h-14 w-full flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 text-left hover:bg-secondary"
                          onClick={() => setOpen(s)}
                        >
                          <span className="min-w-0 flex-1 basis-32 font-bold">
                            {localDate(s.dateFrom, 'short')} – {localDate(s.dateTo, 'short')} {s.dateTo.slice(0, 4)}
                          </span>
                          <span className="order-last basis-full sm:order-none sm:basis-auto">
                            <PeriodBadge state={s.state} />
                          </span>
                          <span className="tabular ml-auto font-bold">{money(s.total)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  <More more={d.more.statements} shown={shown} busy={query.isPlaceholderData} />
                </Section>
              )}
            </>
          )
        }
      </Loaded>
      {open && <StatementSheet periodId={open.periodId} statementId={open.id} onClose={() => setOpen(null)} />}
    </>
  );
}
