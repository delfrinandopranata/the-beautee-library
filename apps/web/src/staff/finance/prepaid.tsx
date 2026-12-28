import { CircleCheck, Ellipsis, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useLocation } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { FormSheet } from '@/components/form-sheet';
import { Badge, Button, Empty, Field, Input, Loaded, Menu, MenuItem, MoneyInput } from '@/components/ui';
import { type MessageKey, useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { More } from '../more.tsx';
import { useShown } from '../shown.ts';
import { List, Row, Section } from '../stock/parts.tsx';
import { ClientSearch } from '../till/add-items.tsx';
import { useMoneyKeys, useOutletPath, useOutletQuery } from '../till/data.ts';
import { type GiftCode, GiftCodes } from '../till/gift-codes.tsx';
import { ReasonSheet } from '../till/reason-sheet.tsx';
import { type Entitled, EntitlementLists, type Entitlements } from './entitled.tsx';

type Ask = { title: MessageKey; hint: MessageKey; path: string; body(reason: string): unknown };
interface Owed {
  enabled: boolean;
  more: boolean;
  credits: { id: string; kind: 'gift' | 'goodwill' | 'referral'; hint: string; state: 'active' | 'frozen' | 'closed'; balance: number; client: string | null; at: number }[];
  totals: { credit: { owed: number; ledger: number }; membership: { owed: number; ledger: number }; packages: { ledger: number } };
}

/** Prepaid value from both sides: what one client can still use and what the outlet still owes. */
export default function Prepaid() {
  const { t } = useI18n();
  const { can } = useSession();
  // The client profile leads here with its client.
  const from = useLocation().state as { client?: { id: string; name: string } } | null;
  const [client, setClient] = useState(from?.client ?? null);
  return (
    <>
      <PageHeader title={t('fin.prepaid')} description={t('fin.prepaid_lead')} />
      {can('pos.sell') && can('clients.read') && (
        <Section
          title={client ? client.name : t('fin.of_client')}
          action={
            client && (
              <Button variant="outline" onClick={() => setClient(null)}>
                {t('fin.other_client')}
              </Button>
            )
          }
        >
          {client ? (
            <OfClient key={client.id} client={client} />
          ) : (
            <div className="max-w-xl">
              <ClientSearch onPick={setClient} />
            </div>
          )}
        </Section>
      )}
      {(can('plans.manage') || can('ledger.read')) && <Outlet />}
    </>
  );
}

function OfClient({ client }: { client: { id: string; name: string } }) {
  const { t } = useI18n();
  const { can } = useSession();
  const branch = useBranch();
  const at = useOutletPath();
  const shown = useShown(50, client.id);
  const query = useOutletQuery<Entitlements>(`prepaid:${client.id}`, `prepaid/${client.id}`, { shown: shown.n });
  const [ask, setAsk] = useState<Ask | null>(null);
  const [giving, setGiving] = useState(false);
  const menu = (e: Entitled) => {
    if (!can('pos.adjust') || e.type === 'credit') return null;
    const { item } = e;
    const frozen = item.state === 'frozen';
    const pause: Ask =
      e.type === 'package'
        ? {
            title: frozen ? 'fin.resume' : 'fin.pause',
            hint: frozen ? 'fin.resume_hint' : 'fin.pause_hint',
            path: at(`packages/${item.id}/freeze`),
            body: (reason) => ({ frozen: !frozen, reason, version: item.version }),
          }
        : {
            title: frozen ? 'fin.resume' : 'fin.pause',
            hint: frozen ? 'fin.resume_hint' : 'fin.pause_hint',
            path: at(`memberships/${item.id}/state`),
            body: (reason) => ({ action: frozen ? 'unfreeze' : 'freeze', reason, version: item.version }),
          };
    return (
      <Menu
        trigger={
          <Button variant="ghost" size="icon" aria-label={t('common.actions')}>
            <Ellipsis aria-hidden />
          </Button>
        }
      >
        <MenuItem onSelect={() => setAsk(pause)}>{t(pause.title)}</MenuItem>
        {e.type === 'membership' && (
          <MenuItem
            onSelect={() =>
              setAsk({
                title: 'fin.cancel_membership',
                hint: 'fin.cancel_membership_hint',
                path: at(`memberships/${item.id}/state`),
                body: (reason) => ({ action: 'cancel', reason, version: item.version }),
              })
            }
          >
            {t('fin.cancel_membership')}
          </MenuItem>
        )}
      </Menu>
    );
  };
  return (
    <>
      <Loaded query={query}>
        {(d) =>
          d.packages.length + d.memberships.length + d.credits.length === 0 ? (
            <p className="text-muted-foreground">{t('fin.client_has_none')}</p>
          ) : (
            <>
              <EntitlementLists data={d} zone={branch.timeZone} actions={menu} />
              <More more={d.more} shown={shown} busy={query.isPlaceholderData} />
            </>
          )
        }
      </Loaded>
      {can('credit.issue') && branch.features.includes('stored_value') && (
        <Button variant="outline" className="mt-2" onClick={() => setGiving(true)}>
          {t('fin.give_credit')}
        </Button>
      )}
      {ask && <ReasonSheet title={t(ask.title)} description={t(ask.hint)} action={t(ask.title)} path={ask.path} body={ask.body} onClose={() => setAsk(null)} />}
      {giving && <GiveCredit client={client} onClose={() => setGiving(false)} />}
    </>
  );
}

function GiveCredit({ client, onClose }: { client: { id: string; name: string }; onClose(): void }) {
  const { t } = useI18n();
  const at = useOutletPath();
  const [amount, setAmount] = useState<number | null>(null);
  const [days, setDays] = useState('');
  const [reason, setReason] = useState('');
  const save = useAction({ refresh: useMoneyKeys(), onDone: onClose });
  const valid = days === '' || (Number(days) >= 1 && Number(days) <= 1095);
  return (
    <FormSheet
      title={t('fin.give_credit')}
      description={t('fin.give_credit_hint', { name: client.name })}
      action={t('fin.give_credit')}
      busy={save.busy}
      onClose={onClose}
      onSave={() => save.run({ path: at('credits'), body: { clientId: client.id, amount, reason: reason.trim(), validDays: days ? Number(days) : null } })}
    >
      <Field label={t('common.amount')} needed={!amount && t('common.wrong.missing')}>
        <MoneyInput value={amount} onValue={setAmount} />
      </Field>
      <Field label={t('fin.valid_days')} needed={!valid && t('fin.valid_days_range')} optional>
        <Input inputMode="numeric" className="max-w-32" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, '').slice(0, 4))} />
      </Field>
      <Field label={t('common.reason')} needed={!reason.trim() && t('common.wrong.missing')}>
        <Input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormSheet>
  );
}

function Outlet() {
  const { t, money, date } = useI18n();
  const { can } = useSession();
  const { timeZone } = useBranch();
  const at = useOutletPath();
  const shown = useShown();
  const query = useOutletQuery<Owed>('stored-value', 'stored-value', { shown: shown.n });
  const [ask, setAsk] = useState<Ask | null>(null);
  const [fresh, setFresh] = useState<{ id: string; balance: number } | null>(null);
  const [codes, setCodes] = useState<GiftCode[]>([]);
  return (
    <Loaded query={query}>
      {(d) => {
        const lines = [
          { key: 'packages', label: t('fin.packages'), owed: d.totals.packages.ledger, ledger: d.totals.packages.ledger },
          { key: 'credit', label: t('fin.gifts_credit'), ...d.totals.credit },
          { key: 'membership', label: t('fin.memberships'), ...d.totals.membership },
        ];
        return (
          <>
            <Section title={t('fin.owed')} hint={t(d.enabled ? 'fin.owed_hint' : 'fin.owed_off')}>
              <List>
                {lines.map((l) => (
                  <Row
                    key={l.key}
                    title={l.label}
                    detail={l.owed !== l.ledger && t('fin.ledger_says', { amount: money(l.ledger) })}
                    end={
                      <>
                        {l.key !== 'packages' &&
                          (l.owed === l.ledger ? (
                            <Badge tone="success" icon={CircleCheck}>
                              {t('fin.agrees')}
                            </Badge>
                          ) : (
                            <Badge tone="attention" icon={TriangleAlert}>
                              {t('fin.differs')}
                            </Badge>
                          ))}
                        <span className="tabular font-bold">{money(l.owed)}</span>
                      </>
                    }
                  />
                ))}
              </List>
            </Section>
            <Section title={t('fin.gifts_credit')}>
              {d.credits.length === 0 ? (
                <Empty title={t('fin.no_credits')}>{t('fin.no_credits_hint')}</Empty>
              ) : (
                <List>
                  {d.credits.map((c) => (
                    <Row
                      key={c.id}
                      title={c.client ?? t('fin.gift_ending', { hint: c.hint })}
                      detail={`${t(`pos.credit_kind.${c.kind}`)}, ${date(c.at, timeZone, 'short')}`}
                      end={
                        <>
                          {c.state === 'frozen' && <Badge tone="attention">{t('fin.blocked')}</Badge>}
                          <span className="tabular font-bold">{money(c.balance)}</span>
                          {can('credit.issue') && c.state !== 'closed' && (
                            <Menu
                              trigger={
                                <Button variant="ghost" size="icon" aria-label={t('fin.credit_actions', { name: c.client ?? c.hint })}>
                                  <Ellipsis aria-hidden />
                                </Button>
                              }
                            >
                              <MenuItem
                                onSelect={() =>
                                  setAsk({
                                    title: c.state === 'frozen' ? 'fin.unblock' : 'fin.block',
                                    hint: c.state === 'frozen' ? 'fin.unblock_hint' : 'fin.block_hint',
                                    path: at(`credits/${c.id}/state`),
                                    body: (reason) => ({ action: c.state === 'frozen' ? 'unfreeze' : 'freeze', reason }),
                                  })
                                }
                              >
                                {t(c.state === 'frozen' ? 'fin.unblock' : 'fin.block')}
                              </MenuItem>
                              {c.kind === 'gift' && <MenuItem onSelect={() => setFresh(c)}>{t('fin.new_code')}</MenuItem>}
                            </Menu>
                          )}
                        </>
                      }
                    />
                  ))}
                </List>
              )}
              <More more={d.more} shown={shown} busy={query.isPlaceholderData} />
            </Section>
            {ask && <ReasonSheet title={t(ask.title)} description={t(ask.hint)} action={t(ask.title)} path={ask.path} body={ask.body} onClose={() => setAsk(null)} />}
            {fresh && (
              <NewCode
                id={fresh.id}
                onClose={() => setFresh(null)}
                onCode={(code) => {
                  setCodes([{ lineId: fresh.id, accountId: fresh.id, code, amount: fresh.balance }]);
                  setFresh(null);
                }}
              />
            )}
            <GiftCodes codes={codes} onClose={() => setCodes([])} />
          </>
        );
      }}
    </Loaded>
  );
}

function NewCode({ id, onClose, onCode }: { id: string; onClose(): void; onCode(code: string): void }) {
  const { t } = useI18n();
  const at = useOutletPath();
  const [reason, setReason] = useState('');
  const save = useAction<{ code: string }>({ refresh: useMoneyKeys(), success: null, onDone: (r) => onCode(r.code) });
  return (
    <FormSheet
      title={t('fin.new_code')}
      description={t('fin.new_code_hint')}
      action={t('fin.new_code')}
      busy={save.busy}
      onClose={onClose}
      onSave={() => save.run({ path: at(`credits/${id}/state`), body: { action: 'new_code', reason: reason.trim() } })}
    >
      <Field label={t('common.reason')} needed={!reason.trim() && t('common.wrong.missing')}>
        <Input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </FormSheet>
  );
}
