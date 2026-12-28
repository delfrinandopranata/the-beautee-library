import { CircleCheck, Clock, FileUp, TriangleAlert } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { PageHeader } from '@/components/chrome';
import { FormSheet } from '@/components/form-sheet';
import { asTyped, Badge, Button, Choices, Confirm, Empty, Field, Input, Loaded, MoneyInput, Note, Select, Sheet, Textarea } from '@/components/ui';
import { type MessageKey, useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { More } from '../more.tsx';
import { useShown } from '../shown.ts';
import { List, Row, Section } from '../stock/parts.tsx';
import { CHANNEL_LABEL, useMoneyKeys, useOutletPath, useOutletQuery } from '../till/data.ts';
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

interface StatementLine {
  id: string;
  reference: string;
  gross: number;
  fee: number;
  state: 'matched' | 'exception' | 'resolved';
  issue: '' | Problem['issue'];
  note: string;
  invoiceId: string | null;
  invoice: string | null;
  resolvedBy: string | null;
}

/** Providers usually pay out within a few days. After this many, a missing payment is worth a question. */
const LATE = 7;

export default function Settlements() {
  const { t, money, localDate, date } = useI18n();
  const { timeZone } = useBranch();
  const { can } = useSession();
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<Statement | null>(null);
  const [bank, setBank] = useState<Statement | null>(null);
  const [fix, setFix] = useState<Problem | null>(null);
  const shown = useShown(200);
  const query = useOutletQuery<Data>('settlements', 'settlements', { shown: shown.n });
  const now = Math.floor(query.dataUpdatedAt / 1000);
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
                      figure={money(x.gross)}
                      end={
                        <>
                          <Badge tone="attention" icon={TriangleAlert}>
                            {t(`fin.issue.${x.issue}`)}
                          </Badge>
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
                      figure={money(s.net)}
                      end={
                        <>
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
                          <Button variant="outline" aria-label={t('fin.statement_open_of', { ref: s.statementId })} onClick={() => setOpen(s)}>
                            {t('fin.statement_open')}
                          </Button>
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
                      figure={money(p.amount)}
                      end={now - p.at >= LATE * 86_400 && <Badge tone="attention">{t('fin.waiting_days', { n: Math.floor((now - p.at) / 86_400) })}</Badge>}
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
      {open && <StatementSheet statement={open} manages={manages} onClose={() => setOpen(null)} />}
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
  const file = useRef<HTMLInputElement>(null);
  const { rows, bad } = parseStatement(text, currency);
  const read = async (chosen: File | undefined) => {
    if (file.current) file.current.value = '';
    if (!chosen) return;
    // A spreadsheet file is no text. It has to be saved as CSV first.
    const content = chosen.size > 1_000_000 ? '' : await chosen.text();
    if (!content.trim() || content.includes('\0')) toast.error(t('fin.file_unreadable'));
    else setText(content);
  };
  const gross = rows.reduce((a, r) => a + r.gross, 0);
  const fee = rows.reduce((a, r) => a + r.fee, 0);
  return (
    <FormSheet
      title={t('fin.import')}
      description={t('fin.import_hint')}
      action={t('fin.import_save')}
      busy={save.busy}
      disabled={rows.length > 500 || bad.length > 0}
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
      <Field label={t('fin.provider')} hint={t('fin.provider_hint')} needed={!provider.trim() && t('common.wrong.missing')}>
        <Input maxLength={60} value={provider} onChange={(e) => setProvider(e.target.value)} />
      </Field>
      <Field label={t('fin.statement_no')} hint={t('fin.statement_no_hint')} needed={statementId.trim().length < 4 && t('common.wrong.short', { n: 4 })}>
        <Input {...asTyped} maxLength={80} value={statementId} onChange={(e) => setStatementId(e.target.value)} />
      </Field>
      <Field label={t('common.date')}>
        <Input type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <div className="grid gap-1">
        <input
          ref={file}
          type="file"
          accept=".csv,.txt,.tsv,text/csv,text/plain"
          className="sr-only"
          tabIndex={-1}
          aria-label={t('fin.file')}
          onChange={(e) => void read(e.target.files?.[0])}
        />
        <Button variant="outline" className="justify-self-start" onClick={() => file.current?.click()}>
          <FileUp aria-hidden /> {t('fin.file')}
        </Button>
        <p className="text-sm text-muted-foreground">{t('fin.file_hint')}</p>
      </div>
      <Field
        label={t('fin.rows')}
        hint={t('fin.rows_hint')}
        needed={!rows.length && t('common.wrong.missing')}
        error={bad.length ? t('fin.rows_bad', { rows: bad.slice(0, 8).join(', ') }) : undefined}
      >
        <Textarea rows={7} className="font-mono" {...asTyped} value={text} onChange={(e) => setText(e.target.value)} />
      </Field>
      {rows.length > 0 && <Note>{t('fin.rows_sum', { n: rows.length, gross: money(gross), fee: money(fee), net: money(gross - fee) })}</Note>}
    </FormSheet>
  );
}

/** Every row of one statement, and the way back when it was imported wrongly. */
function StatementSheet({ statement: s, manages, onClose }: { statement: Statement; manages: boolean; onClose(): void }) {
  const { t, money, localDate } = useI18n();
  const at = useOutletPath();
  const query = useOutletQuery<{ lines: StatementLine[] }>(`settlement-${s.id}`, `settlements/${s.id}`);
  const [asking, setAsking] = useState(false);
  const undo = useAction({ refresh: useMoneyKeys(), success: 'fin.takeback_done', onDone: onClose });
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${s.provider} ${s.statementId}`}
      description={`${localDate(s.date)}, ${t('fin.statement_sum', { n: s.lines, gross: money(s.gross), fee: money(s.fee) })}`}
      footer={
        manages &&
        !s.bankReference && (
          <Button variant="outline" onClick={() => setAsking(true)}>
            {t('fin.takeback')}
          </Button>
        )
      }
    >
      <Loaded query={query}>
        {(d) => (
          <List label={t('fin.rows')}>
            {d.lines.map((l) => (
              <Row
                key={l.id}
                title={l.reference}
                detail={
                  <>
                    {t('fin.line_fee', { fee: money(l.fee) })}
                    {l.invoice && l.invoiceId && (
                      <Link className="block w-fit underline underline-offset-4" to={`/team/till/${l.invoiceId}`}>
                        {l.invoice}
                      </Link>
                    )}
                    {l.note && <span className="block break-words">{[l.note, l.resolvedBy].filter(Boolean).join(', ')}</span>}
                  </>
                }
                figure={money(l.gross)}
                end={l.issue && <Badge tone={l.state === 'exception' ? 'attention' : 'neutral'}>{t(`fin.issue.${l.issue}`)}</Badge>}
              />
            ))}
          </List>
        )}
      </Loaded>
      <Confirm
        open={asking}
        onOpenChange={setAsking}
        title={t('fin.takeback_title')}
        body={t('fin.takeback_hint')}
        action={t('fin.takeback')}
        busy={undo.busy}
        onConfirm={() => undo.run({ path: at(`settlements/${s.id}/withdraw`), body: {} })}
      />
    </Sheet>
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
      disabled={differs}
      onClose={onClose}
      onSave={() => save.run({ path: at(`settlements/${s.id}/bank`), body: { bankReference: reference.trim(), amount, date } })}
    >
      <Field label={t('fin.bank_amount')} error={differs ? t('error.bank_amount_differs') : undefined} needed={amount === null && t('common.wrong.missing')}>
        <MoneyInput value={amount} onValue={setAmount} />
      </Field>
      <Field label={t('fin.bank_reference')} needed={reference.trim().length < 4 && t('common.wrong.short', { n: 4 })}>
        <Input maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} />
      </Field>
      <Field label={t('common.date')}>
        <Input type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
    </FormSheet>
  );
}

function ResolveSheet({ problem: x, payments, onClose }: { problem: Problem; payments: OpenPayment[]; onClose(): void }) {
  const { t, money, date } = useI18n();
  const { timeZone } = useBranch();
  const at = useOutletPath();
  const fits = payments.filter((p) => p.channel === x.method);
  const same = fits.filter((p) => p.amount === x.gross);
  const groups = [
    { label: t('fin.same_amount'), list: same },
    { label: t('fin.other_payments'), list: fits.filter((p) => p.amount !== x.gross) },
  ].filter((g) => g.list.length > 0);
  // The reference already says which payment it is when only the amount differs.
  const [tender, setTender] = useState(fits.find((p) => p.reference === x.reference)?.id ?? '');
  const [note, setNote] = useState('');
  const save = useAction({ refresh: useMoneyKeys(), onDone: onClose });
  return (
    <FormSheet
      title={t('fin.resolve')}
      description={`${x.reference}, ${money(x.gross)}`}
      action={t('fin.resolve_save')}
      busy={save.busy}
      onClose={onClose}
      onSave={() => save.run({ path: at(`settlement-lines/${x.id}/resolve`), body: { tenderId: tender || null, note: note.trim() } })}
    >
      <Note>{t(`fin.issue_hint.${x.issue}` as MessageKey)}</Note>
      <Field label={t('fin.link_payment')} optional>
        <Select value={tender} onChange={(e) => setTender(e.target.value)}>
          <option value="">{t('fin.no_payment')}</option>
          {groups.map((g) => (
            <optgroup key={g.label} label={g.label}>
              {g.list.map((p) => (
                <option key={p.id} value={p.id}>
                  {[p.reference, money(p.amount), p.invoice, date(p.at, timeZone, 'short')].filter(Boolean).join(', ')}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
      </Field>
      <Field label={t('fin.explanation')} needed={!note.trim() && t('common.wrong.missing')}>
        <Input maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </FormSheet>
  );
}
