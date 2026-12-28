import { cashFor } from '@tbl/domain';
import { Clock } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { FormSheet } from '@/components/form-sheet';
import { Badge, Button, Checkbox, Choices, Confirm, Empty, Field, Input, Loaded, MoneyInput, Note } from '@/components/ui';
import { type MessageKey, useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { More } from '../more.tsx';
import { useShown } from '../shown.ts';
import { List, Row, Section } from '../stock/parts.tsx';
import { CHANNEL_LABEL, type Channel, useMoneyKeys, useOutletPath, useOutletQuery } from './data.ts';
import { MerchantCheck } from './pay.tsx';
import { ReasonSheet } from './reason-sheet.tsx';

interface Awaiting {
  id: string;
  code: string;
  starts: number;
  required: number;
  received: number;
  holdExpires: number;
  claimedAt: number | null;
  client: string | null;
}
interface Ended {
  id: string;
  code: string;
  state: string;
  starts: number;
  client: string | null;
  amount: number;
}
interface Loose {
  id: string;
  channel: Channel;
  reference: string | null;
  amount: number;
  at: number;
  note?: string;
  code: string | null;
  client: string | null;
  /** The bill it was meant for, when it is not a deposit. */
  invoiceId?: string | null;
  invoice?: string | null;
}
interface Queue {
  asOf: number;
  awaiting: Awaiting[];
  more: boolean;
  claimed: (Awaiting & { state: string })[];
  unmatched: Loose[];
  disputed: Loose[];
  toReturn: Ended[];
  toReview: Ended[];
  stranded: Ended[];
  waivers: (Ended & { at: number; requestedBy: string | null; note: string | null })[];
}
type Ask = { title: MessageKey; hint: MessageKey; action: MessageKey; path: string; body(reason: string): unknown };

export default function Deposits() {
  const { t, money, date, time } = useI18n();
  const { timeZone } = useBranch();
  const { can } = useSession();
  const at = useOutletPath();
  const refresh = useMoneyKeys();
  const shown = useShown();
  const query = useOutletQuery<Queue>('deposits', 'deposits', { every: 30_000, shown: shown.n });
  const [record, setRecord] = useState<Awaiting | null>(null);
  const [attach, setAttach] = useState<Loose | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [release, setRelease] = useState<Ended | null>(null);
  const freed = useAction({ refresh, onDone: () => setRelease(null) });
  const [nothing, setNothing] = useState<Awaiting | null>(null);
  const said = useAction({ refresh, onDone: () => setNothing(null) });
  const verifies = can('tenders.verify');
  const decides = can('refunds.approve');
  const waives = can('visits.override');
  const ended = (v: Ended, end: ReactNode) => (
    <Row
      key={v.id}
      title={v.client ?? t('pos.no_client')}
      detail={
        <span className="tabular">
          {v.code}, {date(v.starts, timeZone, 'short')}, {t(`visit.state.${v.state}` as MessageKey)}
        </span>
      }
      end={
        <>
          <span className="tabular font-bold">{money(v.amount)}</span>
          {end}
        </>
      }
    />
  );
  const refund = (id: string, kind: 'visit' | 'payment'): Ask => ({
    title: 'pos.give_back',
    hint: 'pos.give_back_hint',
    action: 'pos.give_back_ask',
    path: at(`deposits/${id}/refund`),
    body: (reason) => ({ kind, reason }),
  });
  return (
    <>
      <PageHeader title={t('pos.deposits')} description={t('pos.deposits_lead')} />
      <Loaded query={query}>
        {(d) => {
          const count =
            d.awaiting.length + d.claimed.length + d.unmatched.length + d.disputed.length + d.toReturn.length + d.toReview.length + d.stranded.length + d.waivers.length;
          if (count === 0) return <Empty title={t('pos.no_deposits')}>{t('pos.no_deposits_hint')}</Empty>;
          return (
            <>
              {d.waivers.length > 0 && (
                <Section title={t('pos.waive')} hint={t(waives ? 'pos.waive_hint' : 'pos.waive_wait')}>
                  <List>
                    {d.waivers.map((v) => (
                      <Row
                        key={v.id}
                        title={v.client ?? t('pos.no_client')}
                        detail={
                          <>
                            <span className="tabular block">
                              {v.code}, {date(v.starts, timeZone, 'short')} {time(v.starts, timeZone)}
                            </span>
                            {v.requestedBy && <span className="block">{t('pos.waive_by', { name: v.requestedBy })}</span>}
                            {v.note && <span className="block break-words">{v.note}</span>}
                          </>
                        }
                        end={
                          <>
                            <span className="tabular font-bold">{money(v.amount)}</span>
                            {waives &&
                              (['approve', 'refuse'] as const).map((decision) => (
                                <Button
                                  key={decision}
                                  variant="outline"
                                  onClick={() =>
                                    setAsk({
                                      title: `pos.waive_${decision}`,
                                      hint: `pos.waive_${decision}_hint`,
                                      action: `pos.waive_${decision}`,
                                      path: at(`visits/${v.id}/waiver`),
                                      body: (reason) => ({ decision, reason }),
                                    })
                                  }
                                >
                                  {t(`pos.waive_${decision}`)}
                                </Button>
                              ))}
                          </>
                        }
                      />
                    ))}
                  </List>
                </Section>
              )}
              {d.awaiting.length > 0 && (
                <Section title={t('pos.dep_awaiting')} hint={t('pos.dep_awaiting_hint')}>
                  <List>
                    {d.awaiting.map((v) => (
                      <Row
                        key={v.id}
                        title={v.client ?? t('pos.no_client')}
                        detail={
                          <span className="tabular">
                            {v.code}, {date(v.starts, timeZone, 'short')} {time(v.starts, timeZone)}
                            {v.received > 0 && <span className="block">{t('pos.dep_partly', { amount: money(v.received) })}</span>}
                            {v.claimedAt && <span className="block font-bold text-foreground">{t('pos.dep_said', { time: time(v.claimedAt, timeZone) })}</span>}
                          </span>
                        }
                        end={
                          <>
                            <Badge tone="attention" icon={Clock}>
                              {t('pos.held_until', { time: time(v.holdExpires, timeZone) })}
                            </Badge>
                            <span className="tabular font-bold">{money(v.required - v.received)}</span>
                            {verifies && (
                              <>
                                {v.claimedAt ? (
                                  <Button variant="outline" onClick={() => setNothing(v)}>
                                    {t('pos.dep_nothing')}
                                  </Button>
                                ) : (
                                  <Button variant="outline" disabled={said.busy} onClick={() => said.run({ path: at(`deposits/${v.id}/claim`), body: { open: true } })}>
                                    {t('pos.dep_say')}
                                  </Button>
                                )}
                                <Button onClick={() => setRecord(v)}>{t('pos.dep_record')}</Button>
                              </>
                            )}
                          </>
                        }
                      />
                    ))}
                  </List>
                </Section>
              )}
              {d.claimed.length > 0 && (
                <Section title={t('pos.dep_claimed')} hint={t('pos.dep_claimed_hint')}>
                  <List>
                    {d.claimed.map((v) =>
                      ended(
                        { ...v, amount: v.required - v.received },
                        verifies && (
                          <>
                            <Button variant="outline" onClick={() => setNothing(v)}>
                              {t('pos.dep_nothing')}
                            </Button>
                            <Button onClick={() => setRecord(v)}>{t('pos.dep_record')}</Button>
                          </>
                        ),
                      ),
                    )}
                  </List>
                </Section>
              )}
              {d.unmatched.length > 0 && (
                <Section title={t('pos.dep_late')} hint={t('pos.dep_late_hint')}>
                  <List>
                    {d.unmatched.map((p) => (
                      <Row
                        key={p.id}
                        title={p.client ?? t('pos.no_client')}
                        detail={<PaymentDetail payment={p} />}
                        end={
                          <>
                            <span className="tabular font-bold">{money(p.amount)}</span>
                            {verifies && (
                              <>
                                <Button variant="outline" onClick={() => setAsk(refund(p.id, 'payment'))}>
                                  {t('pos.give_back')}
                                </Button>
                                {!p.invoiceId && <Button onClick={() => setAttach(p)}>{t('pos.dep_attach')}</Button>}
                              </>
                            )}
                          </>
                        }
                      />
                    ))}
                  </List>
                </Section>
              )}
              {d.toReturn.length > 0 && (
                <Section title={t('pos.dep_return')} hint={t('pos.dep_return_hint')}>
                  <List>{d.toReturn.map((v) => ended(v, verifies && <Button onClick={() => setAsk(refund(v.id, 'visit'))}>{t('pos.give_back')}</Button>))}</List>
                </Section>
              )}
              {d.toReview.length > 0 && (
                <Section title={t('pos.dep_review')} hint={t(decides ? 'pos.dep_review_hint' : 'pos.dep_review_wait')}>
                  <List>
                    {d.toReview.map((v) =>
                      ended(
                        v,
                        decides &&
                          (['return', 'keep'] as const).map((decision) => (
                            <Button
                              key={decision}
                              variant="outline"
                              onClick={() =>
                                setAsk({
                                  title: `pos.dep_${decision}_title`,
                                  hint: `pos.dep_${decision}_hint`,
                                  action: `pos.dep_${decision}_action`,
                                  path: at(`deposits/${v.id}/review`),
                                  body: (reason) => ({ decision, reason }),
                                })
                              }
                            >
                              {t(`pos.dep_${decision}_action`)}
                            </Button>
                          )),
                      ),
                    )}
                  </List>
                </Section>
              )}
              {d.stranded.length > 0 && (
                <Section title={t('pos.dep_stranded')} hint={t('pos.dep_stranded_hint')}>
                  <List>
                    {d.stranded.map((v) =>
                      ended(
                        v,
                        verifies && (
                          <Button variant="outline" onClick={() => setRelease(v)}>
                            {t('pos.dep_release')}
                          </Button>
                        ),
                      ),
                    )}
                  </List>
                </Section>
              )}
              {d.disputed.length > 0 && (
                <Section title={t('pos.dep_disputed')}>
                  <List>
                    {d.disputed.map((p) => (
                      <Row
                        key={p.id}
                        title={p.client ?? t('pos.no_client')}
                        detail={
                          <>
                            <PaymentDetail payment={p} />
                            {p.note && <span className="block">{p.note}</span>}
                          </>
                        }
                        end={
                          <>
                            <span className="tabular font-bold">{money(p.amount)}</span>
                            {decides && (
                              <Button
                                variant="outline"
                                onClick={() =>
                                  setAsk({
                                    title: 'pos.dispute_close',
                                    hint: 'pos.dispute_close_hint',
                                    action: 'pos.dispute_close',
                                    path: at(`tenders/${p.id}/dispute`),
                                    body: (note) => ({ open: false, note }),
                                  })
                                }
                              >
                                {t('pos.dispute_close')}
                              </Button>
                            )}
                          </>
                        }
                      />
                    ))}
                  </List>
                </Section>
              )}
              <More more={d.more} shown={shown} busy={query.isPlaceholderData} />
            </>
          );
        }}
      </Loaded>
      {record && <RecordSheet visit={record} onClose={() => setRecord(null)} />}
      {attach && <AttachSheet payment={attach} onClose={() => setAttach(null)} />}
      {ask && <ReasonSheet title={t(ask.title)} description={t(ask.hint)} action={t(ask.action)} path={ask.path} body={ask.body} onClose={() => setAsk(null)} />}
      <Confirm
        open={nothing !== null}
        onOpenChange={(o) => !o && setNothing(null)}
        destructive={false}
        title={t('pos.dep_nothing')}
        body={t('pos.dep_nothing_hint', { code: nothing?.code ?? '' })}
        action={t('pos.dep_nothing')}
        busy={said.busy}
        onConfirm={() => nothing && said.run({ path: at(`deposits/${nothing.id}/claim`), body: { open: false } })}
      />
      <Confirm
        open={release !== null}
        onOpenChange={(o) => !o && setRelease(null)}
        destructive={false}
        title={t('pos.dep_release')}
        body={t('pos.dep_release_body', { amount: money(release?.amount ?? 0) })}
        action={t('pos.dep_release')}
        busy={freed.busy}
        onConfirm={() => release && freed.run({ path: at(`deposits/${release.id}/release`) })}
      />
    </>
  );
}

function PaymentDetail({ payment: p }: { payment: Loose }) {
  const { t, date, time } = useI18n();
  const { timeZone } = useBranch();
  return (
    <span className="tabular block break-words">
      {[t(CHANNEL_LABEL[p.channel]), p.reference, `${date(p.at, timeZone, 'short')} ${time(p.at, timeZone)}`, p.code && t('pos.for_visit', { code: p.code })]
        .filter(Boolean)
        .join(', ')}
      {p.invoiceId && p.invoice && (
        <span className="block">
          {t('pos.late_of')}{' '}
          <Link className="underline underline-offset-4" to={`/team/till/${p.invoiceId}`}>
            {p.invoice}
          </Link>
        </span>
      )}
    </span>
  );
}

function RecordSheet({ visit: v, onClose }: { visit: Awaiting; onClose(): void }) {
  const { t, money, currency } = useI18n();
  const at = useOutletPath();
  const [channel, setChannel] = useState<'transfer' | 'qris' | 'card' | 'cash'>('transfer');
  const [amount, setAmount] = useState<number | null>(v.required - v.received);
  const [reference, setReference] = useState('');
  const [seen, setSeen] = useState(false);
  const [late, setLate] = useState(false);
  const take = channel === 'cash' && amount ? cashFor(amount, v.required - v.received, currency) : null;
  const uneven = channel === 'cash' && Boolean(amount) && take === null;
  const save = useAction<{ outcome: 'confirmed' | 'partial' | 'review' }>({
    refresh: [...useMoneyKeys(), ['desk']],
    success: 'pos.dep_recorded',
    onDone: (r) => (r.outcome === 'review' ? setLate(true) : onClose()),
  });
  return (
    <FormSheet
      title={t('pos.dep_record')}
      description={t('pos.dep_for', { name: v.client ?? '', code: v.code, amount: money(v.required - v.received) })}
      action={t(late ? 'common.close' : 'pos.confirm_received')}
      busy={save.busy}
      disabled={!late && uneven}
      onClose={onClose}
      onSave={() =>
        late
          ? onClose()
          : save.run({
              path: at('deposits/verify'),
              body: { visitId: v.id, channel, amount, reference: channel === 'cash' ? null : reference.trim(), seenInMerchantRecord: true },
            })
      }
    >
      {late ? (
        <Note tone="attention" live>
          {t('pos.dep_too_late')}
        </Note>
      ) : (
        <>
          <Choices
            layout="chips"
            label={t('pos.paid_by')}
            value={channel}
            onValue={(c) => {
              setChannel(c);
              setSeen(false);
            }}
            options={(['transfer', 'qris', 'card', 'cash'] as const).map((c) => ({ value: c, label: t(CHANNEL_LABEL[c]) }))}
          />
          <Field label={t('pos.amount_received')} error={uneven ? t('error.cash_step') : undefined} needed={!amount && t('common.wrong.missing')}>
            <MoneyInput value={amount} onValue={setAmount} />
          </Field>
          {take && take.cash !== take.amount && <Note live>{t('pos.cash_rounded', { amount: money(take.cash) })}</Note>}
          {channel === 'cash' ? (
            <Checkbox label={t('pos.cash_seen')} needed={!seen && t('booking.need_terms')} checked={seen} onCheckedChange={(x) => setSeen(x === true)} />
          ) : (
            <MerchantCheck channel={channel} reference={reference} onReference={setReference} seen={seen} onSeen={setSeen} />
          )}
        </>
      )}
    </FormSheet>
  );
}

function AttachSheet({ payment: p, onClose }: { payment: Loose; onClose(): void }) {
  const { t, money } = useI18n();
  const at = useOutletPath();
  const [code, setCode] = useState('');
  const save = useAction({ refresh: [...useMoneyKeys(), ['desk']], onDone: onClose });
  return (
    <FormSheet
      title={t('pos.dep_attach')}
      description={t('pos.dep_attach_hint', { amount: money(p.amount) })}
      action={t('pos.dep_attach')}
      busy={save.busy}
      onClose={onClose}
      onSave={() => save.run({ path: at(`deposits/${p.id}/attach`), body: { visitCode: code.trim().toUpperCase() } })}
    >
      <Field label={t('pos.visit_code')} needed={code.trim().length !== 6 && t('common.wrong.short', { n: 6 })}>
        <Input autoComplete="off" autoCapitalize="characters" maxLength={6} className="max-w-40 font-mono" value={code} onChange={(e) => setCode(e.target.value)} />
      </Field>
    </FormSheet>
  );
}
