import { useState } from 'react';
import { FormSheet } from '@/components/form-sheet';
import { asTyped, Button, Failed, Field, Input, MoneyInput } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { More } from '../more.tsx';
import { useShown } from '../shown.ts';
import { List, Row, Section } from '../stock/parts.tsx';
import { useMoneyKeys, useOutletPath, useOutletQuery } from '../till/data.ts';

interface Bill {
  kind: 'expense' | 'receipt';
  id: string;
  supplier: string;
  description: string;
  reference: string;
  date: string;
  total: number;
  paid: number;
  owed: number;
}
interface Bills {
  items: Bill[];
  more: boolean;
  /** Everything owed, also what the list does not show. */
  owed: number;
  today: string;
}

/** Expenses and deliveries that were booked as not paid yet, whatever dates the page shows. */
export function BillsToPay() {
  const { t, money, localDate } = useI18n();
  const { can } = useSession();
  const shown = useShown();
  const query = useOutletQuery<Bills>('bills', 'bills', { shown: shown.n });
  const [paying, setPaying] = useState<Bill | null>(null);
  const d = query.data;
  if (!d) return query.error ? <Failed className="mb-8" part={t('fin.bills')} error={query.error} onRetry={() => query.refetch()} /> : null;
  if (!d.items.length) return null;
  return (
    <Section title={t('fin.bills_total', { amount: money(d.owed) })} hint={t('fin.bills_hint')}>
      <List label={t('fin.bills')}>
        {d.items.map((b) => (
          <Row
            key={b.id}
            title={b.supplier || b.description}
            detail={
              <>
                <span className="block">
                  {[t(b.kind === 'receipt' ? 'fin.bill_delivery' : 'fin.source.expense'), b.supplier && b.description, b.reference].filter(Boolean).join(', ')}
                </span>
                <span className="block">
                  {t('fin.bill_since', { date: localDate(b.date) })}
                  {b.paid > 0 && `, ${t('fin.bill_part', { paid: money(b.paid), total: money(b.total) })}`}
                </span>
              </>
            }
            figure={money(b.owed)}
            end={
              can('ledger.manage') && (
                <Button variant="outline" aria-label={`${t('fin.bill_pay')}: ${b.supplier || b.description}, ${money(b.owed)}`} onClick={() => setPaying(b)}>
                  {t('fin.bill_pay')}
                </Button>
              )
            }
          />
        ))}
      </List>
      <More more={d.more} shown={shown} busy={query.isPlaceholderData} />
      {paying && <PaySheet key={paying.id} bill={paying} today={d.today} onClose={() => setPaying(null)} />}
    </Section>
  );
}

function PaySheet({ bill: b, today, onClose }: { bill: Bill; today: string; onClose(): void }) {
  const { t, money } = useI18n();
  const at = useOutletPath();
  const [amount, setAmount] = useState<number | null>(b.owed);
  const [date, setDate] = useState(today);
  const [reference, setReference] = useState('');
  const save = useAction({ refresh: useMoneyKeys(), success: 'fin.bill_saved', onDone: onClose });
  const over = amount !== null && amount > b.owed;
  return (
    <FormSheet
      title={t('fin.bill_pay')}
      description={[b.supplier || b.description, b.reference].filter(Boolean).join(', ')}
      action={t('fin.bill_save')}
      busy={save.busy}
      disabled={over}
      onClose={onClose}
      onSave={() => save.run({ path: at(`bills/${b.kind}/${b.id}/pay`), body: { amount, owed: b.owed, date, reference: reference.trim() } })}
    >
      <Field
        label={t('fin.bill_amount')}
        hint={t('fin.bill_amount_hint', { amount: money(b.owed) })}
        error={over ? t('error.bill_too_much') : undefined}
        needed={!amount && t('common.wrong.missing')}
      >
        <MoneyInput value={amount} onValue={setAmount} />
      </Field>
      <Field label={t('common.date')} needed={!date && t('common.wrong.missing')}>
        <Input type="date" min={b.date} max={today} value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field label={t('fin.bank_reference')} optional>
        <Input {...asTyped} maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} />
      </Field>
    </FormSheet>
  );
}
