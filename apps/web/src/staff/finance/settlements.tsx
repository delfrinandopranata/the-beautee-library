import { CircleCheck, Clock, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { asTyped, Badge, Button, Choices, Empty, Field, Input, Loaded, MoneyInput, Note, Select, Textarea } from '@/components/ui';
import { type MessageKey, useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { More } from '../more.tsx';
import { useShown } from '../shown.ts';
import { List, Row, Section } from '../stock/parts.tsx';
import { CHANNEL_LABEL, useMoneyKeys, useOutletPath, useOutletQuery } from '../till/data.ts';
import { FormSheet } from '../till/draft-sheets.tsx';
import { parseStatement, useToday } from './parts.tsx';

interface Statement {
  id: string;
  provider: string;
  method: 'qris' | 'card';
  statementId: string;
  date: string;
  gross: number;
  fee: number;
  net: number;
  bankReference: string | null;
  bankMatchedAt: number | null;
  lines: number;
  exceptions: number;
}
interface Problem {
  id: string;
  reference: string;
  gross: number;
  fee: number;
  issue: 'unknown_reference' | 'already_settled' | 'amount_differs';
  provider: string;
  statementId: string;
  date: string;
  method: 'qris' | 'card';
}
interface OpenPayment {
  id: string;
  channel: 'qris' | 'card';
  reference: string;
  amount: number;
  at: number;
  invoice: string | null;
}
interface Data {
  statements: Statement[];
  exceptions: Problem[];
  open: OpenPayment[];
  more: { statements: boolean; exceptions: boolean; open: boolean };
}

export default function Settlements() {
  const { t, money, localDate, date } = useI18n();
  const { timeZone } = useBranch();
  const { can } = useSession();
  const [adding, setAdding] = useState(false);
  const [bank, setBank] = useState<Statement | null>(null);
  const [fix, setFix] = useState<Problem | null>(null);
  const shown = useShown(200);
  const query = useOutletQuery<Data>('settlements', 'settlements', { shown: shown.n });
  const manages = can('ledger.manage');
  const more = (is: boolean) => <More more={is} shown={shown} busy={query.isPlaceholderData} />;
  return (
    <>
      <PageHeader title={t('fin.settlements')} description={t('fin.settlements_lead')} actions={manages && <Button onClick={() => setAdding(true)}>{t('fin.import')}</Button>} />
      <Loaded query={query}>
        {(d) => (
          <>
            {d.exceptions.length > 0 && (
              <Section title={t('fin.exceptions')} hint={t('fin.exceptions_hint')}>
                <List>
                  {d.exceptions.map((x) => (
                    <Row
                      key={x.id}
                      title={x.reference}
                      detail={`${x.provider} ${x.statementId}, ${localDate(x.date)}`}
                      end={
                        <>
                          <Badge tone="attention" icon={TriangleAlert}>
                            {t(`fin.issue.${x.issue}`)}
                          </Badge>
                          <span className="tabular font-bold">{money(x.gross)}</span>
                          {manages && (
                            <Button variant="outline" onClick={() => setFix(x)}>
                              {t('fin.resolve')}
                            </Button>
                          )}
                        </>
                      }
                    />
                  ))}
                </List>
                {more(d.more.exceptions)}
              </Section>
            )}
            <Section title={t('fin.statements')}>
              {d.statements.length ? (
                <List>
                  {d.statements.map((s) => (
                    <Row
                      key={s.id}
                      title={`${s.provider} ${s.statementId}`}
                      detail={
                        <>
                          {localDate(s.date)}, {t('fin.statement_sum', { n: s.lines, gross: money(s.gross), fee: money(s.fee) })}
                          {s.bankReference && <span className="block">{t('fin.bank_ref', { ref: s.bankReference })}</span>}
                        </>
                      }
                      end={
                        <>
                          <span className="tabular font-bold">{money(s.net)}</span>
                          {s.bankMatchedAt ? (
                            <Badge tone="success" icon={CircleCheck}>
                              {t('fin.in_bank')}
                            </Badge>
                          ) : manages ? (
                            <Button variant="outline" onClick={() => setBank(s)}>
                              {t('fin.match_bank')}
                            </Button>
                          ) : (
                            <Badge icon={Clock}>{t('fin.not_in_bank')}</Badge>
                          )}
                        </>
                      }
                    />
                  ))}
                </List>
              ) : (
                <Empty title={t('fin.no_statements')}>{t('fin.no_statements_hint')}</Empty>
              )}
              {more(d.more.statements)}
            </Section>
            {d.open.length > 0 && (
              <Section title={t('fin.not_settled')} hint={t('fin.not_settled_hint')}>
                <List>
                  {d.open.map((p) => (
                    <Row
                      key={p.id}
                      title={p.reference}
                      detail={[t(CHANNEL_LABEL[p.channel]), p.invoice, date(p.at, timeZone, 'short')].filter(Boolean).join(', ')}
                      end={<span className="tabular font-bold">{money(p.amount)}</span>}
                    />
                  ))}
                </List>
                {more(d.more.open)}
              </Section>
            )}
          </>
        )}
      </Loaded>
      {adding && <ImportSheet before={query.data?.statements ?? []} onClose={() => setAdding(false)} />}
      {bank && <BankSheet statement={bank} onClose={() => setBank(null)} />}
      {fix && <ResolveSheet problem={fix} payments={query.data?.open ?? []} onClose={() => setFix(null)} />}
    </>
  );
}

function ImportSheet({ before, onClose }: { before: Statement[]; onClose(): void }) {
  const { t, money, currency } = useI18n();
  const at = useOutletPath();
  const today = useToday();
  const [method, setMethod] = useState<'qris' | 'card'>('qris');
  // Most salons have one provider per way to pay, so the one of the newest statement is filled in.
  const [typed, setProvider] = useState<string | null>(null);
  const provider = typed ?? before.find((s) => s.method === method)?.provider ?? '';
  const [statementId, setStatementId] = useState('');
  const [date, setDate] = useState(today);
  const [text, setText] = useState('');
  const save = useAction({ refresh: useMoneyKeys(), success: 'fin.imported', onDone: onClose });
  const { rows, bad } = parseStatement(text, currency);
  const gross = rows.reduce((a, r) => a + r.gross, 0);
  const fee = rows.reduce((a, r) => a + r.fee, 0);
  return (
    <FormSheet
      title={t('fin.import')}
      description={t('fin.import_hint')}
      action={t('fin.import_save')}
      busy={save.busy}
      disabled={!provider.trim() || statementId.trim().length < 4 || !rows.length || rows.length > 500 || bad.length > 0}
      onClose={onClose}
      onSave={() => save.run({ path: at('settlements'), body: { provider: provider.trim(), method, statementId: statementId.trim(), date, lines: rows } })}
    >
      <Choices
        layout="chips"
        label={t('fin.channel')}
        value={method}
        onValue={(v) => setMethod(v)}
        options={(['qris', 'card'] as const).map((m) => ({ value: m, label: t(CHANNEL_LABEL[m]) }))}
      />
      <Field label={t('fin.provider')} hint={t('fin.provider_hint')}>
        <Input maxLength={60} value={provider} onChange={(e) => setProvider(e.target.value)} />
      </Field>
      <Field label={t('fin.statement_no')} hint={t('fin.statement_no_hint')}>
        <Input {...asTyped} maxLength={80} value={statementId} onChange={(e) => setStatementId(e.target.value)} />
      </Field>
      <Field label={t('common.date')}>
        <Input type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field label={t('fin.rows')} hint={t('fin.rows_hint')} error={bad.length ? t('fin.rows_bad', { rows: bad.slice(0, 8).join(', ') }) : undefined}>
        <Textarea rows={7} className="font-mono" {...asTyped} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      {rows.length > 0 && <Note>{t('fin.rows_sum', { n: rows.length, gross: money(gross), fee: money(fee), net: money(gross - fee) })}</Note>}
    </FormSheet>
  );
}

function BankSheet({ statement: s, onClose }: { statement: Statement; onClose(): void }) {
  const { t, money } = useI18n();
  const at = useOutletPath();
  const today = useToday();
  const [amount, setAmount] = useState<number | null>(null);
  const [reference, setReference] = useState('');
  const [date, setDate] = useState(today);
  const save = useAction({ refresh: useMoneyKeys(), onDone: onClose });
  const differs = amount !== null && amount !== s.net;
  return (
    <FormSheet
      title={t('fin.match_bank')}
      description={t('fin.match_bank_hint', { amount: money(s.net) })}
      action={t('fin.match_save')}
      busy={save.busy}
      disabled={amount === null || differs || reference.trim().length < 4}
      onClose={onClose}
      onSave={() => save.run({ path: at(`settlements/${s.id}/bank`), body: { bankReference: reference.trim(), amount, date } })}
    >
      <Field label={t('fin.bank_amount')} error={differs ? t('error.bank_amount_differs') : undefined}>
        <MoneyInput value={amount} onValue={setAmount} />
      </Field>
      <Field label={t('fin.bank_reference')}>
        <Input maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} />
      </Field>
      <Field label={t('common.date')}>
        <Input type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
    </FormSheet>
  );
}

function ResolveSheet({ problem: x, payments, onClose }: { problem: Problem; payments: OpenPayment[]; onClose(): void }) {
  const { t, money } = useI18n();
  const at = useOutletPath();
  const [tender, setTender] = useState('');
  const [note, setNote] = useState('');
  const save = useAction({ refresh: useMoneyKeys(), onDone: onClose });
  return (
    <FormSheet
      title={t('fin.resolve')}
      description={`${x.reference}, ${money(x.gross)}`}
      action={t('fin.resolve_save')}
      busy={save.busy}
      disabled={!note.trim()}
      onClose={onClose}
      onSave={() => save.run({ path: at(`settlement-lines/${x.id}/resolve`), body: { tenderId: tender || null, note: note.trim() } })}
    >
      <Note>{t(`fin.issue_hint.${x.issue}` as MessageKey)}</Note>
      <Field label={t('fin.link_payment')} optional>
        <Select value={tender} onChange={(e) => setTender(e.target.value)}>
          <option value="">{t('fin.no_payment')}</option>
          {payments
            .filter((p) => p.channel === x.method)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {[p.reference, money(p.amount), p.invoice].filter(Boolean).join(', ')}
              </option>
            ))}
        </Select>
      </Field>
      <Field label={t('fin.explanation')}>
        <Input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormSheet>
  );
}
