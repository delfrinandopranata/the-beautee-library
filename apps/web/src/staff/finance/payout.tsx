import { useState } from 'react';
import { useParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { LoadedPage } from '@/components/page';
import { Button, Confirm, Empty, Note, Table } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { BackLink } from '../stock/parts.tsx';
import { useMoneyKeys, useOutletPath, useOutletQuery } from '../till/data.ts';
import { DownloadButton, useDigits, useToday } from './parts.tsx';
import { PeriodBadge, type PeriodState } from './payouts.tsx';
import { StatementSheet } from './statement.tsx';

interface Period {
  id: string;
  dateFrom: string;
  dateTo: string;
  state: PeriodState;
  statements: { id?: string; staffId: string; staff: string; commission: number; adjustments: number; tips: number; total: number; minutes: number | null; carried?: boolean }[];
}

export default function Payout() {
  const { periodId = '' } = useParams();
  const { t, money, number, localDate } = useI18n();
  const digits = useDigits();
  const at = useOutletPath();
  const today = useToday();
  const refresh = useMoneyKeys();
  const query = useOutletQuery<Period>(`payout:${periodId}`, `payouts/${periodId}`);
  const [ask, setAsk] = useState<'lock' | 'paid' | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const run = useAction({ refresh, onDone: () => setAsk(null) });
  return (
    <LoadedPage query={query} title={t('fin.payouts')} back={<BackLink to="/team/payouts">{t('fin.payouts')}</BackLink>}>
      {(p) => {
        const carried = p.statements.filter((s) => s.carried);
        const total = p.statements.reduce((a, s) => a + (s.carried ? 0 : s.total), 0);
        const over = p.dateTo < today;
        return (
          <>
            <PageHeader
              back={<BackLink to="/team/payouts">{t('fin.payouts')}</BackLink>}
              title={`${localDate(p.dateFrom, 'short')} – ${localDate(p.dateTo, 'short')}`}
              description={<PeriodBadge state={p.state} />}
              actions={
                <>
                  {p.state !== 'open' && <DownloadButton path={at(`payouts/${p.id}/export.csv`)} name={`payout-${p.dateFrom}-${p.dateTo}`} />}
                  {p.state === 'open' && (
                    <Button disabled={!over} onClick={() => setAsk('lock')}>
                      {t('fin.lock')}
                    </Button>
                  )}
                  {p.state === 'locked' && <Button onClick={() => setAsk('paid')}>{t('fin.mark_paid')}</Button>}
                </>
              }
            />
            {p.state === 'open' && <Note className="mb-5">{t(over ? 'fin.preview' : 'fin.preview_running')}</Note>}
            {p.statements.length === 0 ? (
              <Empty title={t('fin.no_earnings')}>{t('fin.no_earnings_hint')}</Empty>
            ) : (
              <Table
                caption={t('fin.statements_of')}
                className="tabular"
                head={[
                  { key: 'name', label: t('common.name') },
                  { key: 'total', label: t('common.total'), align: 'right' },
                  { key: 'commission', label: t('fin.commission'), align: 'right' },
                  { key: 'tips', label: t('fin.tips'), align: 'right' },
                  { key: 'adjust', label: t('fin.adjustments'), align: 'right' },
                  { key: 'hours', label: t('fin.hours'), align: 'right' },
                ]}
              >
                {p.statements.map((s) => (
                  <tr key={s.staffId}>
                    <th scope="row">
                      {s.id ? (
                        <Button variant="link" className="text-left" onClick={() => setOpen(s.id ?? null)}>
                          {s.staff}
                        </Button>
                      ) : (
                        s.staff
                      )}
                    </th>
                    <td className="whitespace-nowrap text-right font-bold">{digits(s.total)}</td>
                    <td className="whitespace-nowrap text-right">{digits(s.commission)}</td>
                    <td className="whitespace-nowrap text-right">{digits(s.tips)}</td>
                    <td className="whitespace-nowrap text-right">{digits(s.adjustments)}</td>
                    <td className="whitespace-nowrap text-right">{s.minutes === null ? t('fin.no_hours') : number(Math.round(s.minutes / 6) / 10)}</td>
                  </tr>
                ))}
                <tr className="font-bold">
                  <th scope="row">{t('common.total')}</th>
                  <td className="whitespace-nowrap text-right">{money(total)}</td>
                  <td colSpan={4} />
                </tr>
              </Table>
            )}
            {carried.map((s) => (
              <Note key={s.staffId} className="mt-4">
                {t('fin.carried', { name: s.staff, amount: money(-s.total) })}
              </Note>
            ))}
            <p className="mt-3 max-w-prose text-sm text-muted-foreground">{t('fin.statement_note')}</p>
            <Confirm
              open={ask !== null}
              onOpenChange={(o) => !o && setAsk(null)}
              destructive={false}
              title={t(ask === 'paid' ? 'fin.paid_title' : 'fin.lock_title')}
              body={t(ask === 'paid' ? 'fin.paid_body' : 'fin.lock_body', { amount: money(total) })}
              action={t(ask === 'paid' ? 'fin.mark_paid' : 'fin.lock')}
              busy={run.busy}
              onConfirm={() => run.run({ path: at(`payouts/${p.id}/${ask === 'paid' ? 'paid' : 'lock'}`) })}
            />
            {open && <StatementSheet periodId={p.id} statementId={open} onClose={() => setOpen(null)} />}
          </>
        );
      }}
    </LoadedPage>
  );
}
