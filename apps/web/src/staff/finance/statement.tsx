import { Loaded, Sheet } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { List, Row } from '../stock/parts.tsx';
import { percent, useOutletQuery } from '../till/data.ts';
import { Parts, PeriodBadge, type PeriodState } from './payouts.tsx';

export interface EarningEntry {
  id?: string;
  kind: 'commission' | 'commission_reversal' | 'tip' | 'tip_reversal' | 'adjustment';
  amount: number;
  date: string;
  rate: number | null;
  basis: number | null;
  note: string;
  titleId: string | null;
  titleEn: string | null;
  invoice: string | null;
}
interface Statement {
  id: string;
  staff: string;
  dateFrom: string;
  dateTo: string;
  state: PeriodState;
  paidOn: string | null;
  commission: number;
  adjustments: number;
  tips: number;
  total: number;
  minutes: number | null;
  entries: EarningEntry[];
}

/** Every amount with the work, basis and rate behind it. */
export function Entries({ entries }: { entries: EarningEntry[] }) {
  const { t, money, number, pick, localDate } = useI18n();
  return (
    <List label={t('fin.entries')}>
      {entries.map((e, i) => {
        const reversal = e.kind.endsWith('_reversal');
        const title = e.titleId ? pick({ id: e.titleId, en: e.titleEn ?? '' }) : t(`fin.kind.${e.kind}`);
        const how =
          e.kind === 'commission' && e.rate !== null && e.basis !== null
            ? t('fin.rate_of', { rate: percent(e.rate, number), basis: money(e.basis) })
            : reversal
              ? t('fin.after_refund')
              : e.kind === 'adjustment'
                ? e.note
                : null;
        return (
          <Row
            key={e.id ?? `${e.date}-${String(i)}`}
            title={title}
            detail={[localDate(e.date), e.invoice, how].filter(Boolean).join(', ')}
            end={<span className="tabular font-bold">{e.amount < 0 ? `−${money(-e.amount)}` : money(e.amount)}</span>}
          />
        );
      })}
    </List>
  );
}

export function StatementSheet({ periodId, statementId, onClose }: { periodId: string; statementId: string; onClose(): void }) {
  const { t, money, number, localDate } = useI18n();
  const query = useOutletQuery<Statement>(`statement:${statementId}`, `payouts/${periodId}/statements/${statementId}`);
  const s = query.data;
  return (
    <Sheet
      open
      wide
      onOpenChange={(o) => !o && onClose()}
      title={s?.staff ?? t('fin.statement')}
      {...(s ? { description: `${localDate(s.dateFrom, 'short')} – ${localDate(s.dateTo, 'short')} ${s.dateTo.slice(0, 4)}` } : {})}
    >
      <Loaded query={query}>
        {(d) => (
          <div className="grid gap-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="tabular text-2xl font-bold">{money(d.total)}</p>
              <span className="flex flex-wrap items-center gap-2">
                <PeriodBadge state={d.state} />
                {d.paidOn && <span>{localDate(d.paidOn)}</span>}
              </span>
            </div>
            <p>
              <Parts commission={d.commission} adjustments={d.adjustments} tips={d.tips} />
            </p>
            {d.minutes !== null && <p>{t('fin.hours_were', { n: number(Math.round(d.minutes / 6) / 10) })}</p>}
            <Entries entries={d.entries} />
            <p className="text-sm text-muted-foreground">{t('fin.statement_note')}</p>
          </div>
        )}
      </Loaded>
    </Sheet>
  );
}
