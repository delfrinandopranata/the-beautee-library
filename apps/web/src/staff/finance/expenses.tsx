import { CircleCheck, Hourglass, XCircle } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { FormSheet } from '@/components/form-sheet';
import { asTyped, Badge, Button, Choices, Confirm, Empty, Field, Input, Loaded, MoneyInput, Note, Select, Textarea } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { More } from '../more.tsx';
import { useShown } from '../shown.ts';
import { List, Row, Section } from '../stock/parts.tsx';
import { useMoneyKeys, useOutletPath, useOutletQuery } from '../till/data.ts';
import { AloneBadge } from '../till/ending.tsx';
import { BillsToPay } from './bills.tsx';
import { RangeFields, useMonthRange, yearBack } from './parts.tsx';

interface Expense {
  id: string;
  date: string;
  account: string;
  accountId: string;
  accountEn: string;
  supplier: string;
  description: string;
  amount: number;
  paidFrom: '1010' | '2000';
  reference: string;
  state: 'submitted' | 'approved' | 'rejected';
  version: number;
  mine: boolean;
  alone: boolean;
  /** Why it was rejected. */
  reason: string;
  /** Rejected by the sender. */
  withdrawn: boolean;
  submittedBy: string | null;
  decidedBy: string | null;
  journalId: string | null;
  /** The day the last part was paid, for an expense that was first booked as owed. */
  paidOn: string | null;
}
interface Data {
  today: string;
  /** Nobody else could approve an expense. */
  alone: boolean;
  expenses: Expense[];
  more: boolean;
  /** Everything approved in the period, also what the list does not show. */
  spent: number;
  byAccount: { account: string; amount: number }[];
  accounts: { code: string; nameId: string; nameEn: string }[];
}

export default function Expenses() {
  const { t, money, pick } = useI18n();
  const { can } = useSession();
  const [range, setRange] = useMonthRange();
  const [adding, setAdding] = useState<{ from?: Expense } | null>(null);
  const period = `${range.from}:${range.to}`;
  const [only, setOnly] = useState({ period, account: '' });
  // Other dates start with every category again.
  const account = only.period === period ? only.account : '';
  const shown = useShown(100, `${period}:${account}`);
  const query = useOutletQuery<Data>(`expenses:${period}:${account}`, `expenses?from=${range.from}&to=${range.to}${account ? `&account=${account}` : ''}`, {
    shown: shown.n,
    group: `expenses:${period}:`,
  });
  return (
    <>
      <PageHeader
        title={t('fin.expenses')}
        description={t('fin.expenses_lead')}
        actions={
          can('expenses.submit') && (
            <Button disabled={!query.data} onClick={() => setAdding({})}>
              {t('fin.add_expense')}
            </Button>
          )
        }
      />
      <RangeFields range={range} onRange={setRange} />
      <Loaded query={query}>
        {(d) => {
          const waiting = d.expenses.filter((e) => e.state === 'submitted');
          const decided = d.expenses.filter((e) => e.state !== 'submitted');
          return (
            <>
              {waiting.length > 0 && (
                <Section title={t('fin.to_approve')}>
                  <List>
                    {waiting.map((e) => (
                      <Item key={e.id} expense={e} alone={d.alone} />
                    ))}
                  </List>
                </Section>
              )}
              {can('ledger.read') && <BillsToPay />}
              {decided.length > 0 && (
                <Section title={t('fin.approved_total', { amount: money(account ? (d.byAccount.find((x) => x.account === account)?.amount ?? 0) : d.spent) })}>
                  {d.byAccount.length > 1 && (
                    <Choices
                      layout="chips"
                      label={t('fin.shown_expenses')}
                      className="mb-4"
                      value={account || 'all'}
                      onValue={(v) => setOnly({ period, account: v === 'all' ? '' : v })}
                      options={[
                        { value: 'all', label: t('fin.all_categories') },
                        ...d.byAccount.map((x) => {
                          const a = d.accounts.find((y) => y.code === x.account);
                          return { value: x.account, label: a ? pick({ id: a.nameId, en: a.nameEn }) : x.account, hint: money(x.amount) };
                        }),
                      ]}
                    />
                  )}
                  <List>
                    {decided.map((e) => (
                      <Item
                        key={e.id}
                        expense={e}
                        alone={d.alone}
                        {...(can('expenses.submit') && (e.state === 'approved' || e.mine) ? { onAgain: () => setAdding({ from: e }) } : {})}
                      />
                    ))}
                  </List>
                </Section>
              )}
              <More more={d.more} shown={shown} busy={query.isPlaceholderData} />
              {d.expenses.length === 0 && <Empty title={t('fin.no_expenses')}>{t('fin.no_expenses_hint')}</Empty>}
              {adding && <ExpenseSheet data={d} {...adding} onClose={() => setAdding(null)} />}
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function Item({ expense: e, alone, onAgain }: { expense: Expense; alone: boolean; onAgain?(): void }) {
  const { t, money, pick, localDate } = useI18n();
  const { can } = useSession();
  const at = useOutletPath();
  const [ask, setAsk] = useState<'approve' | 'reject' | 'withdraw' | null>(null);
  const [reason, setReason] = useState('');
  const run = useAction({ refresh: useMoneyKeys(), onDone: () => setAsk(null) });
  const waits = e.state === 'submitted';
  const approves = waits && can('expenses.approve') && (!e.mine || alone);
  const rejects = waits && can('expenses.approve') && !e.mine;
  const decide = (approve: boolean) => run.run({ path: at(`expenses/${e.id}/decide`), body: { approve, reason: reason.trim(), version: e.version } });
  return (
    <Row
      title={e.description}
      detail={
        <>
          <span className="block">{[localDate(e.date), pick({ id: e.accountId, en: e.accountEn }), e.supplier, e.reference].filter(Boolean).join(', ')}</span>
          <span className="block">
            {e.paidOn ? t('fin.paid_on', { date: localDate(e.paidOn) }) : t(e.paidFrom === '1010' ? 'fin.paid_bank' : 'fin.paid_later')},{' '}
            {t('fin.sent_by', { name: e.submittedBy ?? '' })}
            {e.decidedBy && !e.withdrawn && `, ${t(e.state === 'approved' ? 'fin.approved_by' : 'fin.rejected_by', { name: e.decidedBy })}`}
          </span>
          {e.reason && (
            <span className="block">
              {t('common.reason')}: {e.reason}
            </span>
          )}
          {e.journalId && <span className="block">{t('fin.in_ledger')}</span>}
        </>
      }
      figure={money(e.amount)}
      end={
        <>
          {e.alone && <AloneBadge />}
          {e.state === 'approved' && (
            <Badge tone="success" icon={CircleCheck}>
              {t('fin.state.approved')}
            </Badge>
          )}
          {e.state === 'rejected' && <Badge icon={XCircle}>{t(e.withdrawn ? 'fin.state.withdrawn' : 'fin.state.rejected')}</Badge>}
          {waits && !approves && (
            <Badge tone="attention" icon={Hourglass}>
              {t('pos.waits_other')}
            </Badge>
          )}
          {waits && e.mine && (
            <Button variant="outline" onClick={() => setAsk('withdraw')}>
              {t('fin.withdraw')}
            </Button>
          )}
          {rejects && (
            <Button variant="outline" onClick={() => setAsk('reject')}>
              {t('fin.reject')}
            </Button>
          )}
          {onAgain && (
            <Button
              variant={e.state === 'rejected' ? 'outline' : 'link'}
              aria-label={`${t(e.state === 'rejected' ? 'fin.correct' : 'fin.repeat')}: ${e.description}`}
              onClick={onAgain}
            >
              {t(e.state === 'rejected' ? 'fin.correct' : 'fin.repeat')}
            </Button>
          )}
          {approves && <Button onClick={() => setAsk('approve')}>{t('fin.approve')}</Button>}
        </>
      }
    >
      <Confirm
        open={ask === 'approve' || ask === 'withdraw'}
        onOpenChange={(o) => !o && setAsk(null)}
        destructive={ask === 'withdraw'}
        title={t(ask === 'withdraw' ? 'fin.withdraw_title' : 'fin.approve_title', { amount: money(e.amount) })}
        body={t(ask === 'withdraw' ? 'fin.reject_body' : 'fin.approve_body')}
        action={t(ask === 'withdraw' ? 'fin.withdraw' : 'fin.approve')}
        busy={run.busy}
        onConfirm={() => decide(ask === 'approve')}
      />
      {ask === 'reject' && (
        <FormSheet
          title={t('fin.reject_title', { amount: money(e.amount) })}
          description={e.description}
          action={t('fin.reject')}
          busy={run.busy}
          onClose={() => setAsk(null)}
          onSave={() => decide(false)}
        >
          <Field label={t('common.reason')} hint={t('fin.reject_reason_hint')} needed={!reason.trim() && t('common.wrong.missing')}>
            <Textarea maxLength={300} value={reason} onChange={(x) => setReason(x.target.value)} />
          </Field>
        </FormSheet>
      )}
    </Row>
  );
}

/** Starts empty, from a rejected expense that needs a correction, or from an approved one that comes back, such as the rent. */
function ExpenseSheet({ data: d, from, onClose }: { data: Data; from?: Expense; onClose(): void }) {
  const { t, pick } = useI18n();
  const at = useOutletPath();
  const wrong = from?.state === 'rejected' ? from : null;
  const [x, setX] = useState({
    date: wrong?.date ?? d.today,
    account: from?.account ?? '',
    supplier: from?.supplier ?? '',
    description: from?.description ?? '',
    amount: from?.amount ?? null,
    paidFrom: from?.paidFrom ?? '1010',
    reference: wrong?.reference ?? '',
  });
  const set = (change: Partial<typeof x>) => setX({ ...x, ...change });
  const save = useAction({ refresh: useMoneyKeys(), success: 'fin.expense_sent', onDone: onClose });
  return (
    <FormSheet
      title={t('fin.add_expense')}
      action={t('fin.send_expense')}
      busy={save.busy}
      onClose={onClose}
      onSave={() => save.run({ path: at('expenses'), body: { ...x, supplier: x.supplier.trim(), description: x.description.trim(), reference: x.reference.trim() } })}
    >
      {wrong?.reason ? (
        <Note tone="attention" title={t('fin.rejected_because')}>
          {wrong.reason}
        </Note>
      ) : (
        <Note>{t('fin.not_stock')}</Note>
      )}
      <Field label={t('fin.category')} needed={!x.account && t('common.wrong.choose')}>
        <Select value={x.account} onChange={(e) => set({ account: e.target.value })}>
          <option value="">{t('pos.choose')}</option>
          {d.accounts.map((a) => (
            <option key={a.code} value={a.code}>
              {pick({ id: a.nameId, en: a.nameEn })}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('fin.what_for')} needed={!x.description.trim() && t('common.wrong.missing')}>
        <Input maxLength={300} value={x.description} onChange={(e) => set({ description: e.target.value })} />
      </Field>
      <Field label={t('common.amount')} needed={!x.amount && t('common.wrong.missing')}>
        <MoneyInput value={x.amount} onValue={(amount) => set({ amount })} />
      </Field>
      <Field label={t('common.date')}>
        <Input type="date" min={yearBack(d.today)} max={d.today} value={x.date} onChange={(e) => set({ date: e.target.value })} />
      </Field>
      <Field label={t('fin.supplier')} optional>
        <Input maxLength={120} value={x.supplier} onChange={(e) => set({ supplier: e.target.value })} />
      </Field>
      <Field label={t('fin.receipt_no')} hint={t('fin.receipt_no_hint')} optional>
        <Input {...asTyped} maxLength={80} value={x.reference} onChange={(e) => set({ reference: e.target.value })} />
      </Field>
      <Choices
        label={t('fin.payment')}
        value={x.paidFrom}
        onValue={(paidFrom) => set({ paidFrom })}
        options={[
          { value: '1010', label: t('fin.paid_bank'), hint: t('fin.paid_cash_hint') },
          { value: '2000', label: t('fin.paid_later') },
        ]}
      />
    </FormSheet>
  );
}
