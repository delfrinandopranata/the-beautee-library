import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Spread } from '@/components/page';
import { Loaded, Note } from '@/components/ui';
import { ApiFailure, get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import type { Receipt } from '@/staff/till/data';
import { Paper, PrintButton } from '@/staff/till/print';
import { ReceiptPaper } from '@/staff/till/receipt-paper';
import { useLinkToken } from '../account/parts.tsx';

/** A client's own receipt. Access is the visit itself: their account or their private link. */
export default function ClientReceipt() {
  const { visitId = '' } = useParams();
  const { t, money } = useI18n();
  const link = useLinkToken();
  const query = useQuery({
    queryKey: ['receipt', visitId],
    queryFn: () => get<Receipt>(`/v1/visits/${encodeURIComponent(visitId)}/receipt`),
    enabled: link.ready,
    retry: false,
  });
  const notYet = query.error instanceof ApiFailure && query.error.code === 'receipt_not_ready';
  return (
    <Spread className="print:block">
      <div data-left className="no-print">
        <Link to={link.token ? `/visit#${link.token}` : `/visits/${visitId}`} className="mb-2 inline-flex min-h-11 items-center underline underline-offset-4">
          {t('account.your_visit')}
        </Link>
        <PageHeader title={t('pos.receipt')} description={t('pos.receipt_lead')} />
      </div>
      {notYet ? (
        <Note>{t('error.receipt_not_ready')}</Note>
      ) : (
        <Loaded query={query}>
          {(r) => (
            <>
              {r.totals.due > 0 && (
                <Note tone="attention" className="no-print mb-5">
                  {t('pos.receipt_due', { amount: money(r.totals.due) })}
                </Note>
              )}
              {/* The roll width is the salon printer's. A client saves the receipt or prints it as it is. */}
              <div className="no-print mb-6">
                <PrintButton />
              </div>
              <Paper width="80">
                <ReceiptPaper receipt={r} />
              </Paper>
            </>
          )}
        </Loaded>
      )}
    </Spread>
  );
}
