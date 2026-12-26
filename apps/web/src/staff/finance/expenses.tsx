import { CircleCheck, Hourglass, XCircle } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { More } from '@/components/page';
import { asTyped, Badge, Button, Choices, Confirm, Empty, Field, Input, Loaded, MoneyInput, Note, Select } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useShown } from '@/lib/shown';
import { useAction } from '@/lib/use-action';
import { List, Row, Section } from '../stock/parts.tsx';
import { useMoneyKeys, useOutletPath, useOutletQuery } from '../till/data.ts';
import { FormSheet } from '../till/draft-sheets.tsx';
import { AloneBadge } from '../till/ending.tsx';
import { RangeFields, useMonthRange, yearBack } from './parts.tsx';

interface Expense {
  id: string;
  date: string;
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
  submittedBy: string | null;
  decidedBy: string | null;
  journalId: string | null;
}
interface Data {
  today: string;
  /** Nobody else could approve an expense. */
  alone: boolean;
  expenses: Expense[];
  more: boolean;
  /** Everything approved in the period, also what the list does not show. */
  spent: number;
  accounts: { code: string; nameId: string; nameEn: string }[];
}

export default function Expenses() {
  const { t, money } = useI18n();
  const { can } = useSession();
  const [range, setRange] = useMonthRange();
  const [adding, setAdding] = useState(false);
  const shown = useShown(100, `${range.from}:${range.to}`);
  const query = useOutletQuery<Data>(`expenses:${range.from}:${range.to}`, `expenses?from=${range.from}&to=${range.to}`, { shown: shown.n });
  return (
    <>
      <PageHeader
        title={t('fin.expenses')}
        description={t('fin.expenses_lead')}
        actions={
          can('expenses.submit') && (
            <Button disabled={!query.data} onClick={() => setAdding(true)}>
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
              {decided.length > 0 && (
                <Section title={t('fin.approved_total', { amount: money(d.spent) })}>
                  <List>
                    {decided.map((e) => (
                      <Item key={e.id} expense={e} alone={d.alone} />
                    ))}
                  </List>
                </Section>
              )}
              <More more={d.more} shown={shown} busy={query.isPlaceholderData} />
              {d.expenses.length === 0 && <Empty title={t('fin.no_expenses')}>{t('fin.no_expenses_hint')}</Empty>}
              {adding && <ExpenseSheet data={d} onClose={() => setAdding(false)} />}
            </>
          );
        }}
      </Loaded>
    </>
  );
}

function Item({ expense: e, alone }: { expense: Expense; alone: boolean }) {
  const { t, money, pick, localDate } = useI18n();
  const { can } = useSession();
  const at = useOutletPath();
  const [ask, setAsk] = useState<'approve' | 'reject' | null>(null);
  const run = useAction({ refresh: useMoneyKeys(), onDone: () => setAsk(null) });
  const decides = can('expenses.approve') && e.state === 'submitted';
  return (
    <Row
      title={e.description}
      detail={
        <>
          <span className="block">{[localDate(e.date), pick({ id: e.accountId, en: e.accountEn }), e.supplier, e.reference].filter(Boolean).join(', ')}</span>
          <span className="block">
            {t(e.paidFrom === '1010' ? 'fin.paid_bank' : 'fin.paid_later')}, {t('fin.sent_by', { name: e.submittedBy ?? '' })}
            {e.decidedBy && `, ${t(e.state === 'approved' ? 'fin.approved_by' : 'fin.rejected_by', { name: e.decidedBy })}`}
          </span>
          {e.journalId && <span className="block">{t('fin.in_ledger')}</span>}
        </>
      }
      end={
        <>
          <span className="tabular font-bold">{money(e.amount)}</span>
          {e.alone && <AloneBadge />}
          {e.state === 'approved' && (
            <Badge tone="success" icon={CircleCheck}>
              {t('fin.state.approved')}
            </Badge>
          )}
          {e.state === 'rejected' && <Badge icon={XCircle}>{t('fin.state.rejected')}</Badge>}
          {e.state === 'submitted' && (!decides || (e.mine && !alone)) && (
            <Badge tone="attention" icon={Hourglass}>
              {t('pos.waits_other')}
            </Badge>
          )}
          {decides && (
            <>
              <Button variant="outline" onClick={() => setAsk('reject')}>
                {t('fin.reject')}
              </Button>
              {(!e.mine || alone) && <Button onClick={() => setAsk('approve')}>{t('fin.approve')}</Button>}
            </>
          )}
        </>
      }
    >
      <Confirm
        open={ask !== null}
        onOpenChange={(o) => !o && setAsk(null)}
        destructive={ask === 'reject'}
        title={t(ask === 'reject' ? 'fin.reject_title' : 'fin.approve_title', { amount: money(e.amount) })}
        body={t(ask === 'reject' ? 'fin.reject_body' : 'fin.approve_body')}
        action={t(ask === 'reject' ? 'fin.reject' : 'fin.approve')}
        busy={run.busy}
        onConfirm={() => run.run({ path: at(`expenses/${e.id}/decide`), body: { approve: ask === 'approve', version: e.version } })}
      />
    </Row>
  );
}

function ExpenseSheet({ data: d, onClose }: { data: Data; onClose(): void }) {
  const { t, pick } = useI18n();
  const at = useOutletPath();
  const [x, setX] = useState({ date: d.today, account: '', supplier: '', description: '', amount: null as number | null, paidFrom: '1010' as '1010' | '2000', reference: '' });
  const set = (change: Partial<typeof x>) => setX({ ...x, ...change });
  const save = useAction({ refresh: useMoneyKeys(), success: 'fin.expense_sent', onDone: onClose });
  return (
    <FormSheet
      title={t('fin.add_expense')}
      action={t('fin.send_expense')}
      busy={save.busy}
      disabled={!x.account || !x.amount || !x.description.trim()}
      onClose={onClose}
      onSave={() => save.run({ path: at('expenses'), body: { ...x, supplier: x.supplier.trim(), description: x.description.trim(), reference: x.reference.trim() } })}
    >
      <Note>{t('fin.not_stock')}</Note>
      <Field label={t('fin.category')}>
        <Select value={x.account} onChange={(e) => set({ account: e.target.value })}>
          <option value="">{t('pos.choose')}</option>
          {d.accounts.map((a) => (
            <option key={a.code} value={a.code}>
              {pick({ id: a.nameId, en: a.nameEn })}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('fin.what_for')}>
        <Input maxLength={300} value={x.description} onChange={(e) => set({ description: e.target.value })} />
      </Field>
      <Field label={t('common.amount')}>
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
