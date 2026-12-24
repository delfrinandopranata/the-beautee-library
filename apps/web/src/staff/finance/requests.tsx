import { Hourglass } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Badge, Button, Confirm } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { List, Row, Section } from '../stock/parts.tsx';
import { useMoneyKeys, useOutletPath } from '../till/data.ts';

export interface BookRequest {
  id: string;
  date: string;
  amount: number;
  staff: string | null;
  note: string;
  requestedBy: string | null;
  mine: boolean;
  entries: { account: string; debit: number; credit: number }[];
}

/** What waits for a second person before it is posted. */
export function Requests({
  requests,
  alone,
  decides,
  approveBody,
  children,
}: {
  requests: BookRequest[];
  /** Nobody else could approve, so the viewer may. */
  alone: boolean;
  decides: boolean;
  approveBody: string;
  children?(r: BookRequest): ReactNode;
}) {
  const { t, money, localDate } = useI18n();
  const at = useOutletPath();
  const [ask, setAsk] = useState<{ request: BookRequest; approve: boolean } | null>(null);
  const run = useAction({ refresh: useMoneyKeys(), onDone: () => setAsk(null) });
  if (!requests.length) return null;
  const amount = (r: BookRequest) => `${r.amount < 0 ? '−' : ''}${money(Math.abs(r.amount))}`;
  return (
    <Section title={t('fin.to_approve')} hint={t('fin.journal_second')}>
      <List>
        {requests.map((r) => (
          <Row
            key={r.id}
            title={r.staff ? t('fin.adjust_for', { name: r.staff }) : r.note}
            detail={[localDate(r.date), r.staff ? r.note : null, t('pos.refund_asked_by', { name: r.requestedBy ?? '' })].filter(Boolean).join(', ')}
            end={
              <>
                <span className="tabular font-bold">{amount(r)}</span>
                {(!decides || (r.mine && !alone)) && (
                  <Badge tone="attention" icon={Hourglass}>
                    {t('pos.waits_other')}
                  </Badge>
                )}
                {decides && (
                  <>
                    <Button variant="outline" onClick={() => setAsk({ request: r, approve: false })}>
                      {t(r.mine ? 'pos.void_withdraw' : 'fin.reject')}
                    </Button>
                    {(!r.mine || alone) && <Button onClick={() => setAsk({ request: r, approve: true })}>{t('fin.approve')}</Button>}
                  </>
                )}
              </>
            }
          >
            {children?.(r)}
          </Row>
        ))}
      </List>
      {ask && (
        <Confirm
          open
          onOpenChange={(o) => !o && setAsk(null)}
          destructive={!ask.approve}
          title={t(ask.approve ? 'fin.approve_ask' : ask.request.mine ? 'fin.withdraw_ask' : 'fin.reject_ask', { amount: amount(ask.request) })}
          body={ask.approve ? approveBody : t('fin.reject_journal_body')}
          action={t(ask.approve ? 'fin.approve' : ask.request.mine ? 'pos.void_withdraw' : 'fin.reject')}
          busy={run.busy}
          onConfirm={() => run.run({ path: at(`book-requests/${ask.request.id}/decide`), body: { approve: ask.approve } })}
        />
      )}
    </Section>
  );
}
