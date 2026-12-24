import { useParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Loaded } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { BackLink } from '../stock/parts.tsx';
import { CHANNEL_LABEL, type Channel, useOutletQuery } from './data.ts';
import { Paper, PaperRow, PaperRule, usePaper } from './print.tsx';

interface Report {
  id: string;
  branch: string;
  timeZone: string;
  date: string;
  state: 'counted' | 'closed';
  opening: number;
  cashSales: number;
  cashRefunds: number;
  cashIn: number;
  cashOut: number;
  expected: number;
  counted: number;
  variance: number;
  note: string;
  openedAt: number;
  countedAt: number;
  closedAt: number | null;
  openedBy: string | null;
  countedBy: string | null;
  closedBy: string | null;
  alone: boolean;
  others: { channel: Channel; n: number; amount: number }[];
  moves: { kind: 'in' | 'out'; amount: number; reason: string; at: number }[];
}

export default function ShiftReport() {
  const { drawerId = '' } = useParams();
  const { t, money, localDate, time } = useI18n();
  const { width, controls } = usePaper();
  const query = useOutletQuery<Report>(`drawer:${drawerId}`, `drawers/${drawerId}/report`);
  return (
    <>
      <div className="no-print">
        <PageHeader back={<BackLink to="/team/drawer">{t('pos.drawer')}</BackLink>} title={t('pos.shift_report')} />
      </div>
      <Loaded query={query}>
        {(r) => (
          <>
            {controls}
            <Paper width={width}>
              <header className="text-center">
                <img src="/brand/stamp.svg" alt="" className="mx-auto h-[14mm] w-auto" />
                <p className="mt-1 text-[1.25em] font-bold">{t('pos.shift_report')}</p>
                <p>{r.branch}</p>
                <p>{localDate(r.date, 'full')}</p>
              </header>
              <PaperRule />
              <dl>
                <PaperRow label={t('pos.s.opened')} value={`${time(r.openedAt, r.timeZone)} ${r.openedBy ?? ''}`} />
                <PaperRow label={t('pos.s.counted')} value={`${time(r.countedAt, r.timeZone)} ${r.countedBy ?? ''}`} />
                {r.closedAt && <PaperRow label={t('pos.s.closed')} value={`${time(r.closedAt, r.timeZone)} ${r.closedBy ?? ''}`} />}
              </dl>
              <PaperRule />
              <dl>
                <PaperRow label={t('pos.float')} value={money(r.opening)} />
                <PaperRow label={t('pos.s.cash_sales')} value={money(r.cashSales)} />
                <PaperRow label={t('pos.s.cash_refunds')} value={`−${money(r.cashRefunds)}`} />
                <PaperRow label={t('pos.cash_in')} value={money(r.cashIn)} />
                <PaperRow label={t('pos.cash_out')} value={`−${money(r.cashOut)}`} />
                <PaperRow label={t('pos.s.expected')} value={money(r.expected)} strong />
                <PaperRow label={t('pos.counted_cash')} value={money(r.counted)} strong />
                <PaperRow label={t('pos.s.difference')} value={r.variance < 0 ? `−${money(-r.variance)}` : money(r.variance)} strong />
              </dl>
              {r.moves.length > 0 && (
                <>
                  <PaperRule />
                  <dl>
                    {r.moves.map((m, i) => (
                      <PaperRow key={`${m.at}-${String(i)}`} label={`${time(m.at, r.timeZone)} ${m.reason}`} value={m.kind === 'in' ? money(m.amount) : `−${money(m.amount)}`} />
                    ))}
                  </dl>
                </>
              )}
              {r.others.length > 0 && (
                <>
                  <PaperRule />
                  <p className="font-bold">{t('pos.s.others')}</p>
                  <dl>
                    {r.others.map((o) => (
                      <PaperRow key={o.channel} label={`${t(CHANNEL_LABEL[o.channel])} (${o.n})`} value={money(o.amount)} />
                    ))}
                  </dl>
                </>
              )}
              {r.alone && (
                <>
                  <PaperRule />
                  <p>{t('pos.alone')}</p>
                </>
              )}
              {r.note && (
                <>
                  <PaperRule />
                  <p className="whitespace-pre-line">{r.note}</p>
                </>
              )}
              <div className="mt-[14mm] grid grid-cols-2 gap-4 text-center">
                <p className="border-t border-black pt-1">{t('pos.s.sign_cashier')}</p>
                <p className="border-t border-black pt-1">{t('pos.s.sign_manager')}</p>
              </div>
            </Paper>
          </>
        )}
      </Loaded>
    </>
  );
}
