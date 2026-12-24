import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Empty, Loaded } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { BackLink } from '../stock/parts.tsx';
import { type Sale, saleKey } from './data.ts';
import { Paper, usePaper } from './print.tsx';
import { ReceiptPaper } from './receipt-paper.tsx';

export default function ReceiptPage() {
  const { saleId = '' } = useParams();
  const { id } = useBranch();
  const { t } = useI18n();
  const { width, controls } = usePaper();
  const query = useQuery({ queryKey: saleKey(id, saleId), queryFn: () => get<Sale>(`/v1/branches/${id}/sales/${saleId}`) });
  return (
    <>
      <div className="no-print">
        <PageHeader back={<BackLink to={`/team/till/${saleId}`}>{t('pos.back_to_sale')}</BackLink>} title={t('pos.receipt')} />
      </div>
      <Loaded query={query}>
        {(s) =>
          s.state === 'draft' ? (
            <Empty title={t('pos.no_receipt')}>{t('pos.no_receipt_hint')}</Empty>
          ) : (
            <>
              {controls}
              <Paper width={width}>
                <ReceiptPaper receipt={s} />
              </Paper>
            </>
          )
        }
      </Loaded>
    </>
  );
}
