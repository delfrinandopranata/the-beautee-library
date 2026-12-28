import { LockKeyhole, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { FormSheet } from '@/components/form-sheet';
import { Badge, Button, Confirm, Empty, Field, Input, Loaded, MoneyInput, Note, Select, Table, TabPanel, Tabs } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { useKept } from '../memory.ts';
import { BackLink, LinkRow, List, Row, Section } from '../stock/parts.tsx';
import { useMoneyKeys, useOutletPath, useOutletQuery } from '../till/data.ts';
import { AloneBadge } from '../till/ending.tsx';
import { ReasonSheet } from '../till/reason-sheet.tsx';
import { DownloadButton, type Range, RangeFields, useDigits, useMonthRange, useToday } from './parts.tsx';
import { type BookRequest, Requests } from './requests.tsx';

interface Account {
  code: string;
  nameId: string;
  nameEn: string;
  type: string;
}
interface Journal {
  id: string;
  date: string;
  sourceType: string;
  memo: string;
  reversed: number;
  actor: string | null;
  /** Who entered it, when someone else approved it. */
  requestedBy: string | null;
  alone: boolean;
  /** The bill or visit it was posted for. */
  postedFor: { invoiceId: string | null; visitId: string | null; ref: string } | null;
  entries: { account: string; debit: number; credit: number }[];
}
type Balanced = Account & { opening: number; debit: number; credit: number };
interface Ledger {
  balances: Balanced[] | null;
  journals: Journal[];
  next: string | null;
  accounts: Account[];
  closed: { month: string; closedAt: number }[];
  requests: BookRequest[];
  /** Nobody else could approve a journal. */
  alone: boolean;
}
const SOURCES = [
  'invoice',
  'tender',
  'refund',
  'reversal',
  'manual',
  'expense',
  'bill_payment',
  'settlement',
  'bank_receipt',
  'drawer_float',
  'drawer_variance',
  'cash_move',
  'payout',
  'earning_adjustment',
  'membership',
  'goodwill',
  'deposit_attach',
  'deposit_kept',
  'sale_cancel',
  'write_off',
  'goods',
  'opening_stock',
  'receipt',
  'usage',
  'stock',
  'stock_count',
  'transfer_in',
  'transfer_out',
  'reward',
] as const;

const TABS = ['balance', 'journals', 'months'];

/** "1.325.000 Dr": which side a balance is on, instead of a minus sign that means something else for each account. */
function useSigned() {
  const { t } = useI18n();
  const digits = useDigits();
  return (n: number) => (n === 0 ? digits(0) : `${digits(Math.abs(n))} ${t(n > 0 ? 'fin.dr' : 'fin.cr')}`);
}

/** The address of the ledger with other settings. The dates stay as they are. */
function useLedgerLink() {
  const [params] = useSearchParams();
  return (change: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(change)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    return `/team/ledger?${next}`;
  };
}

export default function LedgerPage() {
  const [params] = useSearchParams();
  const account = params.get('account');
  return account && /^\d{1,8}$/.test(account) ? <AccountPage key={account} code={account} /> : <Books />;
}

/** Everything behind the balance of one account. */
function AccountPage({ code }: { code: string }) {
  const { t, pick } = useI18n();
  const digits = useDigits();
  const signed = useSigned();
  const link = useLedgerLink();
  const [range, setRange] = useMonthRange();
  const query = useOutletQuery<Ledger>(`ledger:${range.from}:${range.to}:account:${code}`, `ledger?from=${range.from}&to=${range.to}&account=${code}`);
  const known = query.data?.accounts.find((a) => a.code === code);
  const balance = query.data?.balances?.find((b) => b.code === code);
  const figures = balance && [
    { label: t('fin.opening'), value: signed(balance.opening) },
    { label: t('fin.debit'), value: digits(balance.debit) },
    { label: t('fin.credit'), value: digits(balance.credit) },
    { label: t('fin.closing'), value: signed(balance.opening + balance.debit - balance.credit) },
  ];
  return (
    <>
      <BackLink to={link({ account: null, tab: null })}>{t('fin.trial_balance')}</BackLink>
      <PageHeader title={known ? pick({ id: known.nameId, en: known.nameEn }) : t('fin.account')} description={t('fin.account_lead')} />
      <RangeFields range={range} onRange={setRange} />
      <Loaded query={query}>
        {(d) => (
          <>
            {figures && (
              <dl className="mb-6 grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border border-border bg-card px-4 py-3 sm:grid-cols-4">
                {figures.map((f) => (
                  <div key={f.label}>
                    <dt className="text-sm text-muted-foreground">{f.label}</dt>
                    <dd className="tabular font-bold">{f.value}</dd>
                  </div>
                ))}
              </dl>
            )}
            <Journals key={`${range.from}${range.to}`} first={d} range={range} account={code} />
          </>
        )}
      </Loaded>
    </>
  );
}

function Books() {
  const { t } = useI18n();
  const { can } = useSession();
  const at = useOutletPath();
  const [range, setRange] = useMonthRange();
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab') ?? '';
  const tab = TABS.includes(asked) ? asked : 'balance';
  const setTab = (value: string) =>
    setParams(
      (now) => {
        now.set('tab', value);
        return now;
      },
      { replace: true },
    );
  const [sheet, setSheet] = useState<'journal' | 'close' | null>(null);
  const query = useOutletQuery<Ledger>(`ledger:${range.from}:${range.to}`, `ledger?from=${range.from}&to=${range.to}`);
  const manages = can('ledger.manage');
  return (
    <>
      <PageHeader
        title={t('fin.ledger')}
        description={t('fin.ledger_lead')}
        actions={
          <>
            <DownloadButton path={at(`ledger.csv?from=${range.from}&to=${range.to}`)} name={`ledger-${range.from}-${range.to}`} />
            {manages && (
              <Button onClick={() => setSheet('journal')} disabled={!query.data}>
                {t('fin.new_journal')}
              </Button>
            )}
          </>
        }
      />
      <RangeFields range={range} onRange={setRange} />
      <Loaded query={query}>
        {(d) => (
          <>
            <Requests requests={d.requests} alone={d.alone} decides={manages} approveBody={t('fin.approve_journal_body')}>
              {(r) => <Entries caption={r.note} entries={r.entries} accounts={d.accounts} />}
            </Requests>
            <Tabs
              label={t('fin.ledger')}
              value={tab}
              onValue={setTab}
              tabs={[
                { value: 'balance', label: t('fin.trial_balance') },
                { value: 'journals', label: t('fin.journals') },
                { value: 'months', label: t('fin.months') },
              ]}
            >
              <TabPanel value="balance">
                <Balance rows={d.balances ?? []} />
              </TabPanel>
              <TabPanel value="journals">
                <Journals key={`${range.from}${range.to}`} first={d} range={range} />
              </TabPanel>
              <TabPanel value="months">
                <Section
                  title={t('fin.closed_months')}
                  hint={t('fin.closed_hint')}
                  action={
                    manages && (
                      <Button variant="outline" onClick={() => setSheet('close')}>
                        <LockKeyhole aria-hidden /> {t('fin.close_month')}
                      </Button>
                    )
                  }
                >
                  <Months closed={d.closed} />
                </Section>
              </TabPanel>
            </Tabs>
            {sheet === 'journal' && <JournalSheet accounts={d.accounts} alone={d.alone} onClose={() => setSheet(null)} />}
          </>
        )}
      </Loaded>
      {sheet === 'close' && <CloseMonth closed={query.data?.closed ?? []} onClose={() => setSheet(null)} />}
    </>
  );
}

function Balance({ rows }: { rows: NonNullable<Ledger['balances']> }) {
  const { t, pick } = useI18n();
  const digits = useDigits();
  const signed = useSigned();
  const link = useLedgerLink();
  if (!rows.length) return <Empty title={t('fin.no_postings')}>{t('fin.no_postings_hint')}</Empty>;
  const debit = rows.reduce((a, r) => a + r.debit, 0);
  const credit = rows.reduce((a, r) => a + r.credit, 0);
  return (
    <>
      <p className="mb-3 text-muted-foreground">{t('fin.balance_open')}</p>
      {/* A phone has no room for five columns, so the closing balance leads there. */}
      <div className="sm:hidden">
        <List label={t('fin.trial_balance')}>
          {rows.map((r) => (
            <LinkRow
              key={r.code}
              to={link({ account: r.code, tab: null })}
              title={pick({ id: r.nameId, en: r.nameEn })}
              detail={
                <span className="tabular">
                  {t('fin.debit')} {digits(r.debit)}, {t('fin.credit')} {digits(r.credit)}
                </span>
              }
              amount={signed(r.opening + r.debit - r.credit)}
            />
          ))}
        </List>
        <p className="tabular mt-3 font-bold">{t('fin.totals_are', { debit: digits(debit), credit: digits(credit) })}</p>
      </div>
      <Table
        caption={t('fin.trial_balance')}
        className="tabular hidden sm:block"
        head={[
          { key: 'account', label: t('fin.account') },
          { key: 'opening', label: t('fin.opening'), align: 'right' },
          { key: 'debit', label: t('fin.debit'), align: 'right' },
          { key: 'credit', label: t('fin.credit'), align: 'right' },
          { key: 'closing', label: t('fin.closing'), align: 'right' },
        ]}
      >
        {rows.map((r) => (
          <tr key={r.code}>
            <th scope="row" className="min-w-44 font-normal">
              <span className="text-muted-foreground">{r.code}</span>{' '}
              <Link to={link({ account: r.code, tab: null })} className="-my-2.5 inline-block py-2.5 underline underline-offset-4">
                {pick({ id: r.nameId, en: r.nameEn })}
              </Link>
            </th>
            <td className="whitespace-nowrap text-right">{signed(r.opening)}</td>
            <td className="whitespace-nowrap text-right">{digits(r.debit)}</td>
            <td className="whitespace-nowrap text-right">{digits(r.credit)}</td>
            <td className="whitespace-nowrap text-right font-bold">{signed(r.opening + r.debit - r.credit)}</td>
          </tr>
        ))}
        <tr className="font-bold">
          <th scope="row">{t('common.total')}</th>
          <td />
          <td className="whitespace-nowrap text-right">{digits(debit)}</td>
          <td className="whitespace-nowrap text-right">{digits(credit)}</td>
          <td />
        </tr>
      </Table>
      <p className="mt-3 text-sm text-muted-foreground">{t('fin.balance_note')}</p>
    </>
  );
}

/** The bill it was posted for, or the visit. Whoever may not open it reads the number. */
function PostedFor({ of }: { of: NonNullable<Journal['postedFor']> }) {
  const { can } = useSession();
  const to = of.invoiceId ? `/team/till/${of.invoiceId}` : can('visits.read') ? `/team/calendar?visit=${of.visitId}` : null;
  return to ? (
    <Link to={to} className="whitespace-nowrap underline underline-offset-4">
      {of.ref}
    </Link>
  ) : (
    of.ref
  );
}

/** With an account, each row says what the journal did to that account. Without one, it shows the whole journal. */
function Journals({ first, range, account }: { first: Ledger; range: Range; account?: string }) {
  const { t, pick, localDate } = useI18n();
  const signed = useSigned();
  const { can } = useSession();
  const at = useOutletPath();
  const [pages, setPages] = useKept<string[]>(`ledger:${range.from}:${range.to}:${account ?? ''}`, []);
  const [reverse, setReverse] = useState<Journal | null>(null);
  const before = pages.at(-1);
  const more = useOutletQuery<Ledger>(
    `ledger:${range.from}:${range.to}:${account ?? ''}:${before}`,
    `ledger?from=${range.from}&to=${range.to}&before=${before}${account ? `&account=${account}` : ''}`,
    { enabled: Boolean(before) },
  );
  const page = before ? more.data : first;
  if (!first.journals.length) return <Empty title={t(account ? 'fin.account_gone' : 'fin.no_postings')}>{t('fin.no_postings_hint')}</Empty>;
  const names = new Map(first.accounts.map((a) => [a.code, pick({ id: a.nameId, en: a.nameEn })]));
  const moved = (j: Journal) => j.entries.reduce((a, e) => a + (e.account === account ? e.debit - e.credit : 0), 0);
  const against = (j: Journal) => [...new Set(j.entries.filter((e) => e.account !== account).map((e) => names.get(e.account)))].join(', ');
  const source = (s: string) => {
    const known = SOURCES.find((x) => x === s);
    return t(known ? `fin.source.${known}` : 'fin.source.other');
  };
  return (
    <>
      <Loaded query={before ? more : { data: page, error: null, isPending: false, refetch: () => undefined }}>
        {(d) => (
          <List>
            {d.journals.map((j) => (
              <Row
                key={j.id}
                title={source(j.sourceType)}
                detail={
                  <>
                    {j.postedFor && (
                      <>
                        <PostedFor of={j.postedFor} />,{' '}
                      </>
                    )}
                    {[localDate(j.date), j.requestedBy && !j.alone ? t('pos.refund_people', { asked: j.requestedBy, approved: j.actor ?? '' }) : j.actor, j.memo]
                      .filter(Boolean)
                      .join(', ')}
                    {account && <span className="block">{t('fin.against', { names: against(j) })}</span>}
                  </>
                }
                figure={account && signed(moved(j))}
                end={
                  <>
                    {j.alone && <AloneBadge />}
                    {j.reversed ? (
                      <Badge>{t('fin.reversed')}</Badge>
                    ) : (
                      ['manual', 'expense', 'bill_payment'].includes(j.sourceType) &&
                      can('ledger.manage') && (
                        <Button variant="link" onClick={() => setReverse(j)}>
                          {t('fin.reverse')}
                        </Button>
                      )
                    )}
                  </>
                }
              >
                {!account && <Entries caption={source(j.sourceType)} entries={j.entries} accounts={first.accounts} />}
              </Row>
            ))}
          </List>
        )}
      </Loaded>
      <div className="mt-4 flex gap-2">
        {pages.length > 0 && (
          <Button variant="outline" onClick={() => setPages(pages.slice(0, -1))}>
            {t('fin.newer')}
          </Button>
        )}
        {page?.next && (
          <Button variant="outline" onClick={() => setPages([...pages, page.next ?? ''])}>
            {t('fin.older')}
          </Button>
        )}
      </div>
      {reverse && (
        <ReasonSheet
          title={t('fin.reverse')}
          description={t('fin.reverse_hint')}
          action={t('fin.reverse')}
          path={at(`journals/${reverse.id}/reverse`)}
          body={(reason) => ({ reason })}
          onClose={() => setReverse(null)}
        />
      )}
    </>
  );
}

function Entries({ caption, entries, accounts }: { caption: string; entries: Journal['entries']; accounts: Account[] }) {
  const { t, pick } = useI18n();
  const digits = useDigits();
  const names = new Map(accounts.map((a) => [a.code, pick({ id: a.nameId, en: a.nameEn })]));
  return (
    <table className="tabular mt-2 w-full text-sm">
      <caption className="sr-only">{caption}</caption>
      <thead className="sr-only">
        <tr>
          <th scope="col">{t('fin.account')}</th>
          <th scope="col">{t('fin.debit')}</th>
          <th scope="col">{t('fin.credit')}</th>
        </tr>
      </thead>
      <tbody>
        {entries.map((e, i) => (
          <tr key={`${e.account}-${String(i)}`}>
            <th scope="row" className={`py-0.5 text-left font-normal ${e.credit ? 'pl-5' : ''}`}>
              {names.get(e.account)}
            </th>
            <td className="w-24 text-right">{e.debit ? digits(e.debit) : ''}</td>
            <td className="w-24 text-right">{e.credit ? digits(e.credit) : ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const monthName = (month: string, locale: string) =>
  new Intl.DateTimeFormat(locale === 'id' ? 'id-ID' : 'en-ID', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));

function Months({ closed }: { closed: Ledger['closed'] }) {
  const { t, locale, date } = useI18n();
  const { timeZone } = useBranch();
  if (!closed.length) return <p className="text-muted-foreground">{t('fin.none_closed')}</p>;
  return (
    <List>
      {closed.map((m) => (
        <Row key={m.month} title={monthName(m.month, locale)} end={<span className="text-muted-foreground">{t('fin.closed_on', { date: date(m.closedAt, timeZone) })}</span>} />
      ))}
    </List>
  );
}

function CloseMonth({ closed, onClose }: { closed: Ledger['closed']; onClose(): void }) {
  const { t, locale } = useI18n();
  const at = useOutletPath();
  const today = useToday();
  const last = closed[0]?.month;
  const following = (m: string) => {
    const [y = 0, n = 0] = m.split('-').map(Number);
    return n === 12 ? `${y + 1}-01` : `${y}-${String(n + 1).padStart(2, '0')}`;
  };
  const previous = () => {
    const [y = 0, n = 0] = today.split('-').map(Number);
    return n === 1 ? `${y - 1}-12` : `${y}-${String(n - 1).padStart(2, '0')}`;
  };
  // Months close in order. Before the first one, the books may start in any past month.
  const [month, setMonth] = useState(last ? following(last) : previous());
  const run = useAction({ refresh: useMoneyKeys(), success: 'fin.month_closed', onDone: onClose });
  return (
    <Confirm
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('fin.close_title', { month: monthName(month || previous(), locale) })}
      body={t('fin.close_body')}
      action={t('fin.close_month')}
      busy={run.busy}
      onConfirm={() => run.run({ path: at('periods/close'), body: { month } })}
    >
      {!last && (
        <Field label={t('fin.month')}>
          <Input type="month" max={previous()} value={month} onChange={(e) => setMonth(e.target.value)} />
        </Field>
      )}
    </Confirm>
  );
}

interface EntryDraft {
  id: string;
  account: string;
  side: 'debit' | 'credit';
  amount: number | null;
}
const entry = (side: EntryDraft['side']): EntryDraft => ({ id: crypto.randomUUID(), account: '', side, amount: null });

function JournalSheet({ accounts, alone, onClose }: { accounts: Account[]; alone: boolean; onClose(): void }) {
  const { t, pick, money } = useI18n();
  const at = useOutletPath();
  const today = useToday();
  const [date, setDate] = useState(today);
  const [memo, setMemo] = useState('');
  const [entries, setEntries] = useState<EntryDraft[]>(() => [entry('debit'), entry('credit')]);
  const save = useAction({ refresh: useMoneyKeys(), success: alone ? 'fin.posted' : 'fin.journal_sent', onDone: onClose });
  const set = (id: string, change: Partial<EntryDraft>) => setEntries(entries.map((e) => (e.id === id ? { ...e, ...change } : e)));
  const sum = (side: EntryDraft['side']) => entries.reduce((a, e) => a + (e.side === side ? (e.amount ?? 0) : 0), 0);
  const off = sum('debit') - sum('credit');
  return (
    <FormSheet
      title={t('fin.new_journal')}
      description={`${t('fin.journal_hint')} ${t(alone ? 'fin.journal_alone' : 'fin.journal_second')}`}
      action={t(alone ? 'fin.post' : 'fin.journal_send')}
      busy={save.busy}
      disabled={off !== 0}
      onClose={onClose}
      onSave={() =>
        save.run({
          path: at('journals'),
          body: {
            date,
            memo: memo.trim(),
            entries: entries.map((e) => ({ account: e.account, debit: e.side === 'debit' ? e.amount : 0, credit: e.side === 'credit' ? e.amount : 0 })),
          },
        })
      }
    >
      <Field label={t('common.date')}>
        <Input type="date" max={today} value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field label={t('fin.memo')} needed={!memo.trim() && t('common.wrong.missing')}>
        <Input maxLength={300} value={memo} onChange={(e) => setMemo(e.target.value)} />
      </Field>
      {entries.map((e, i) => (
        <fieldset key={e.id} className="grid gap-3 rounded-lg border border-border p-3">
          <legend className="px-1 font-bold">{t('fin.entry', { n: i + 1 })}</legend>
          <Field label={t('fin.account')} needed={!e.account && t('common.wrong.choose')}>
            <Select value={e.account} onChange={(x) => set(e.id, { account: x.target.value })}>
              <option value="">{t('pos.choose')}</option>
              {accounts.map((a) => (
                <option key={a.code} value={a.code}>
                  {a.code} {pick({ id: a.nameId, en: a.nameEn })}
                </option>
              ))}
            </Select>
          </Field>
          <div className="flex items-end gap-2">
            <Field label={t('fin.side')} className="w-28">
              <Select value={e.side} onChange={(x) => set(e.id, { side: x.target.value as EntryDraft['side'] })}>
                <option value="debit">{t('fin.debit')}</option>
                <option value="credit">{t('fin.credit')}</option>
              </Select>
            </Field>
            <Field label={t('common.amount')} needed={!e.amount && t('common.wrong.missing')} className="min-w-0 flex-1">
              <MoneyInput value={e.amount} onValue={(amount) => set(e.id, { amount })} />
            </Field>
            <Button
              variant="ghost"
              size="icon"
              disabled={entries.length < 3}
              aria-label={t('fin.remove_entry', { n: i + 1 })}
              onClick={() => setEntries(entries.filter((x) => x.id !== e.id))}
            >
              <Trash2 aria-hidden />
            </Button>
          </div>
        </fieldset>
      ))}
      <div>
        <Button variant="outline" disabled={entries.length >= 40} onClick={() => setEntries([...entries, entry(off > 0 ? 'credit' : 'debit')])}>
          <Plus aria-hidden /> {t('fin.add_entry')}
        </Button>
      </div>
      {off !== 0 && <Note tone="attention">{t('fin.off_by', { amount: money(Math.abs(off)) })}</Note>}
    </FormSheet>
  );
}
