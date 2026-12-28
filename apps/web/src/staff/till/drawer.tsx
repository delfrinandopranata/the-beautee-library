import { ArrowDownToLine, ArrowUpFromLine, CircleCheck, Hourglass } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { FormSheet, SmallForm } from '@/components/form-sheet';
import { Badge, Button, Choices, Field, Input, Loaded, MoneyInput, Note, Select, Textarea } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { More } from '../more.tsx';
import { useShown } from '../shown.ts';
import { LinkRow, List, Row, Section } from '../stock/parts.tsx';
import { CashCount } from './cash-count.tsx';
import { useMoneyKeys, useOutletPath, useOutletQuery } from './data.ts';
import { AloneBadge } from './ending.tsx';

interface Account {
  code: string;
  nameId: string;
  nameEn: string;
}
interface Current {
  id: string;
  state: 'open' | 'counted';
  opening: number;
  date: string;
  openedAt: number;
  openedBy: string | null;
  expected: number | null;
  counted: number | null;
  variance: number | null;
  note: string;
  mine: boolean;
  countedBy: string | null;
  version: number;
}
interface Drawers {
  current: Current | null;
  moves: { id: string; kind: 'in' | 'out'; amount: number; reason: string; accountId: string; accountEn: string; at: number; actor: string | null }[];
  more: boolean;
  past: { id: string; date: string; openedAt: number; closedAt: number; counted: number; variance: number; alone: number }[];
  lastCounted: number;
  /** Nobody else could accept a difference. */
  alone: boolean;
  accounts: Account[];
  moveAccounts: { in: string[]; out: string[] };
  staff: { id: string; name: string }[];
}
/** The account for tips the salon still owes to its team. */
const TIPS = '2200';

/** One shift of the cash drawer: open, move, count, close. */
export default function Drawer() {
  const { t, money, localDate, time } = useI18n();
  const { timeZone } = useBranch();
  const shown = useShown(30);
  const query = useOutletQuery<Drawers>('drawers', 'drawers', { shown: shown.n });
  return (
    <>
      <PageHeader title={t('pos.drawer')} description={t('pos.drawer_lead')} />
      <Loaded query={query}>
        {(d) => (
          <>
            {!d.current && <Opening last={d.lastCounted} first={d.past.length === 0} />}
            {d.current?.state === 'open' && <Shift data={d} current={d.current} />}
            {d.current?.state === 'counted' && <Difference current={d.current} alone={d.alone} />}
            {d.past.length > 0 && (
              <Section title={t('pos.past_shifts')}>
                <List>
                  {d.past.map((p) => (
                    <LinkRow
                      key={p.id}
                      to={`/team/drawer/${p.id}`}
                      title={localDate(p.date)}
                      detail={
                        <span className="tabular">
                          {time(p.openedAt, timeZone)}–{time(p.closedAt, timeZone)}
                        </span>
                      }
                      end={
                        <>
                          {p.variance === 0 ? (
                            <Badge tone="success" icon={CircleCheck}>
                              {t('pos.matches')}
                            </Badge>
                          ) : (
                            <Badge tone="attention">{t(p.variance < 0 ? 'pos.short_by' : 'pos.over_by', { amount: money(Math.abs(p.variance)) })}</Badge>
                          )}
                          {p.alone === 1 && <AloneBadge />}
                          <span className="tabular font-bold">{money(p.counted)}</span>
                        </>
                      }
                    />
                  ))}
                </List>
                <More more={d.more} shown={shown} busy={query.isPlaceholderData} />
              </Section>
            )}
          </>
        )}
      </Loaded>
    </>
  );
}

function Opening({ last, first }: { last: number; first: boolean }) {
  const { t, money } = useI18n();
  const at = useOutletPath();
  const [opening, setOpening] = useState<number | null>(null);
  const [difference, setDifference] = useState<'1010' | '3000'>('1010');
  const open = useAction({ refresh: useMoneyKeys(), success: 'pos.drawer_opened' });
  const moved = opening !== null && opening !== last;
  return (
    <Section title={t('pos.open_drawer')}>
      <SmallForm className="grid max-w-md gap-5" onSave={() => open.run({ path: at('drawers'), body: { opening, difference } })}>
        <CashCount
          label={t('pos.float')}
          hint={first ? t('pos.float_first') : t('pos.float_hint', { amount: money(last) })}
          value={opening}
          onValue={setOpening}
          needed={opening === null && t('common.wrong.missing')}
        />
        {moved && (
          <div className="grid gap-2">
            <p className="font-bold" aria-hidden>
              {t(first ? 'pos.float_first_source' : 'pos.float_source')}
            </p>
            <Choices
              label={t(first ? 'pos.float_first_source' : 'pos.float_source')}
              value={difference}
              onValue={(v) => setDifference(v)}
              options={[
                { value: '1010', label: t(opening > last ? 'pos.float_from_bank' : 'pos.float_to_bank') },
                { value: '3000', label: t(opening > last ? 'pos.float_from_owner' : 'pos.float_to_owner') },
              ]}
            />
          </div>
        )}
        <div>
          <Button type="submit" busy={open.busy}>
            {t('pos.open_drawer')}
          </Button>
        </div>
      </SmallForm>
    </Section>
  );
}

function Shift({ data: d, current: c }: { data: Drawers; current: Current }) {
  const { t, money, time, pick } = useI18n();
  const { timeZone } = useBranch();
  const at = useOutletPath();
  const [move, setMove] = useState<'in' | 'out' | null>(null);
  const [counting, setCounting] = useState(false);
  const [counted, setCounted] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const count = useAction({ refresh: useMoneyKeys(), success: 'pos.counted', onDone: () => setCounting(false) });
  return (
    <>
      <Section
        title={t('pos.drawer_open')}
        hint={t('pos.drawer_open_hint', { time: time(c.openedAt, timeZone), name: c.openedBy ?? '', amount: money(c.opening) })}
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setMove('in')}>
              <ArrowDownToLine aria-hidden /> {t('pos.cash_in')}
            </Button>
            <Button variant="outline" onClick={() => setMove('out')}>
              <ArrowUpFromLine aria-hidden /> {t('pos.cash_out')}
            </Button>
            <Button onClick={() => setCounting(true)}>{t('pos.count')}</Button>
          </div>
        }
      >
        {d.moves.length > 0 ? (
          <List label={t('pos.cash_moves')}>
            {d.moves.map((m) => (
              <Row
                key={m.id}
                title={m.reason}
                detail={
                  <span className="tabular">
                    {time(m.at, timeZone)}, {m.actor}, {pick({ id: m.accountId, en: m.accountEn })}
                  </span>
                }
                end={
                  <span className="tabular font-bold">
                    {m.kind === 'in' ? '+' : '−'}
                    {money(m.amount)}
                  </span>
                }
              />
            ))}
          </List>
        ) : (
          <p className="text-muted-foreground">{t('pos.no_moves')}</p>
        )}
      </Section>
      {move && <MoveSheet kind={move} data={d} drawerId={c.id} onClose={() => setMove(null)} />}
      {counting && (
        <FormSheet
          title={t('pos.count')}
          description={t('pos.count_hint')}
          action={t('pos.count_save')}
          busy={count.busy}
          onClose={() => setCounting(false)}
          onSave={() => count.run({ path: at(`drawers/${c.id}/count`), body: { counted, note: note.trim(), version: c.version } })}
        >
          <CashCount label={t('pos.counted_cash')} needed={counted === null && t('common.wrong.missing')} value={counted} onValue={setCounted} />
          <Field label={t('common.note')} optional>
            <Textarea maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </FormSheet>
      )}
    </>
  );
}

function MoveSheet({ kind, data: d, drawerId, onClose }: { kind: 'in' | 'out'; data: Drawers; drawerId: string; onClose(): void }) {
  const { t, pick } = useI18n();
  const at = useOutletPath();
  const [amount, setAmount] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [account, setAccount] = useState('');
  const [person, setPerson] = useState('');
  const tip = kind === 'out' && account === TIPS;
  const save = useAction({ refresh: useMoneyKeys(), onDone: onClose });
  return (
    <FormSheet
      title={t(kind === 'in' ? 'pos.cash_in' : 'pos.cash_out')}
      action={t(kind === 'in' ? 'pos.cash_in_save' : 'pos.cash_out_save')}
      busy={save.busy}
      onClose={onClose}
      onSave={() => save.run({ path: at(`drawers/${drawerId}/moves`), body: { kind, amount, reason: reason.trim(), account, staffId: tip ? person : null } })}
    >
      <Field label={t('common.amount')} needed={!amount && t('common.wrong.missing')}>
        <MoneyInput value={amount} onValue={setAmount} />
      </Field>
      <Field label={t(kind === 'in' ? 'pos.cash_from' : 'pos.cash_for')} needed={!account && t('common.wrong.choose')}>
        <Select value={account} onChange={(e) => setAccount(e.target.value)}>
          <option value="">{t('pos.choose')}</option>
          {d.accounts
            .filter((a) => d.moveAccounts[kind].includes(a.code))
            .map((a) => (
              <option key={a.code} value={a.code}>
                {pick({ id: a.nameId, en: a.nameEn })}
              </option>
            ))}
        </Select>
      </Field>
      {tip && (
        <Field label={t('pos.tip_for')} hint={t('pos.tip_for_hint')} needed={!person && t('common.wrong.choose')}>
          <Select value={person} onChange={(e) => setPerson(e.target.value)}>
            <option value="">{t('pos.choose')}</option>
            {d.staff.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label={t('common.reason')} needed={!reason.trim() && t('common.wrong.missing')}>
        <Input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormSheet>
  );
}

function Difference({ current: c, alone }: { current: Current; alone: boolean }) {
  const { t, money } = useI18n();
  const { can } = useSession();
  const at = useOutletPath();
  const [note, setNote] = useState('');
  const close = useAction({ refresh: useMoneyKeys() });
  const send = (accept: boolean) => close.run({ path: at(`drawers/${c.id}/close`), body: { accept, note: note.trim(), version: c.version } });
  const variance = c.variance ?? 0;
  return (
    <Section
      title={t(variance < 0 ? 'pos.short_by' : 'pos.over_by', { amount: money(Math.abs(variance)) })}
      hint={t('pos.difference_hint', { counted: money(c.counted ?? 0), expected: money(c.expected ?? 0), name: c.countedBy ?? '' })}
    >
      {c.note && <Note className="mb-4">{c.note}</Note>}
      {can('drawer.approve') ? (
        <SmallForm className="grid max-w-md gap-4" onSave={(again) => send(!again)}>
          <Field label={t('pos.difference_note')} needed={!note.trim() && t('common.wrong.missing')}>
            <Textarea maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          {c.mine && !alone && <Note tone="attention">{t('error.second_person_required')}</Note>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" busy={close.busy} disabled={c.mine && !alone}>
              {t('pos.accept_difference')}
            </Button>
            <Button type="submit" name="other" variant="outline" busy={close.busy}>
              {t('pos.count_again')}
            </Button>
          </div>
        </SmallForm>
      ) : (
        <Badge tone="attention" icon={Hourglass}>
          {t('pos.waits_other')}
        </Badge>
      )}
      <p className="mt-4">
        <Link className="inline-flex min-h-11 items-center underline underline-offset-4" to={`/team/drawer/${c.id}`}>
          {t('pos.shift_report')}
        </Link>
      </p>
    </Section>
  );
}
