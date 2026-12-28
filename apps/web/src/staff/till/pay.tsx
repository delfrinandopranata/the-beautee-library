import { useQuery } from '@tanstack/react-query';
import { CURRENCIES, cashFor, likelyCash } from '@tbl/domain';
import { useEffect, useState } from 'react';
import { FormSheet } from '@/components/form-sheet';
import { MerchantQr } from '@/components/merchant-qr.tsx';
import { Button, Checkbox, Choices, Failed, Field, Input, Loaded, MoneyInput, Note, PartFailed } from '@/components/ui';
import { giftBalance } from '@/lib/gift';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { CHANNEL_LABEL, type Channel, type IssuedSale, useMoneyKeys, useOutletPath, useOutletQuery, useTill } from './data.ts';
import type { GiftCode } from './gift-codes.tsx';

interface Paid {
  id: string;
  state: 'verified' | 'pending';
  change: number;
  due: number;
  gifts: GiftCode[];
}

export function PaySheet({
  sale: s,
  way,
  onClose,
  onGifts,
  onStarted,
  onChange,
}: {
  sale: IssuedSale;
  way: Channel;
  onClose(): void;
  onGifts(g: GiftCode[] | undefined): void;
  onStarted(tenderId: string): void;
  onChange(back: number): void;
}) {
  const { t, money, currency } = useI18n();
  const at = useOutletPath();
  const waiting = s.allPayments.filter((p) => p.state === 'pending').reduce((a, p) => a + p.amount, 0);
  const [amount, setAmount] = useState<number | null>(Math.max(0, s.totals.due - waiting) || s.totals.due);
  const [given, setGiven] = useState<number | null>(null);
  const [credit, setCredit] = useState<{ code: string; accountId: string | null }>({ code: '', accountId: null });
  const digital = way === 'qris' || way === 'transfer' || way === 'card';
  const pay = useAction<Paid>({
    refresh: useMoneyKeys(),
    success: digital ? null : 'pos.payment_taken',
    onDone: (r) => {
      onClose();
      onGifts(r.gifts);
      onChange(r.change);
      if (r.state === 'pending') onStarted(r.id);
    },
  });
  // What settles the bill in cash is rounded to the smallest coin. Every other way stays exact.
  const take = way === 'cash' && amount ? cashFor(amount, s.totals.due, currency) : null;
  const uneven = way === 'cash' && Boolean(amount) && take === null;
  const short = take !== null && given !== null && given < take.cash;
  const oddGiven = given !== null && given % CURRENCIES[currency].coin !== 0;
  const over = Boolean(amount) && (take?.amount ?? amount ?? 0) > s.totals.due;
  const send = () => {
    if (!amount) return;
    const extra =
      way === 'cash' ? { given: take?.cash === 0 ? 0 : given } : way === 'credit' ? { code: credit.accountId ? null : credit.code.trim(), accountId: credit.accountId } : {};
    pay.run({ path: at(`sales/${s.id}/tenders`), body: { method: way, amount, version: s.version, ...extra } });
  };
  return (
    <FormSheet
      title={t(CHANNEL_LABEL[way])}
      description={t('pos.still_due', { amount: money(s.totals.due) })}
      action={t(way === 'cash' ? 'pos.take_cash' : way === 'credit' ? 'pos.use_credit' : 'pos.wait_payment')}
      busy={pay.busy}
      disabled={over || uneven || short || oddGiven}
      onClose={onClose}
      onSave={send}
    >
      <Field
        label={t('pos.amount_now')}
        hint={t('pos.amount_hint')}
        error={over ? t('pos.too_much') : uneven ? t('error.cash_step') : undefined}
        needed={!amount && t('common.wrong.missing')}
      >
        <MoneyInput value={amount} onValue={setAmount} />
      </Field>
      {take && !over && take.cash !== take.amount && (
        <Note live>{take.cash === 0 ? t('pos.cash_nothing', { amount: money(take.amount) }) : t('pos.cash_rounded', { amount: money(take.cash) })}</Note>
      )}
      {take && !over && take.cash > 0 && (
        <>
          <Field
            label={t('pos.cash_given')}
            error={oddGiven ? t('error.cash_step') : short ? t('error.cash_short') : undefined}
            needed={given === null && t('common.wrong.missing')}
          >
            <MoneyInput value={given} onValue={setGiven} />
          </Field>
          <Choices
            layout="chips"
            label={t('pos.cash_quick')}
            className="tabular"
            value={given === null ? null : String(given)}
            onValue={(v) => setGiven(Number(v))}
            options={likelyCash(take.cash, currency).map((v, i) => ({ value: String(v), label: i === 0 ? t('pos.exact') : money(v) }))}
          />
          {given !== null && !short && !oddGiven && (
            <p role="status" className="tabular text-2xl font-bold">
              {t('pos.change', { amount: money(given - take.cash) })}
            </p>
          )}
        </>
      )}
      {way === 'credit' && <CreditChoice sale={s} value={credit} onValue={setCredit} onAmount={(left) => setAmount(Math.min(left, s.totals.due))} />}
      {digital && <Note>{t(`pos.${way}_hint`)}</Note>}
    </FormSheet>
  );
}

interface Entitled {
  credits: { id: string; kind: string; balance: number; state: string; branchId: string; expiresAt: number | null }[];
}

function CreditChoice({
  sale: s,
  value,
  onValue,
  onAmount,
}: {
  sale: IssuedSale;
  value: { code: string; accountId: string | null };
  onValue(v: { code: string; accountId: string | null }): void;
  onAmount(left: number): void;
}) {
  const { t, money } = useI18n();
  const branch = useBranch();
  const query = useOutletQuery<Entitled>(`prepaid:${s.client?.id}`, `prepaid/${s.client?.id}`, { enabled: s.client !== null });
  const own = (query.data?.credits ?? []).filter(
    (c) => c.state === 'active' && c.balance > 0 && c.branchId === branch.id && (c.expiresAt === null || c.expiresAt > Date.now() / 1000),
  );
  return (
    <>
      <PartFailed query={query} part={t('pos.credit_of', { name: s.client?.name ?? '' })} />
      {own.length > 0 && (
        <Choices
          label={t('pos.credit_of', { name: s.client?.name ?? '' })}
          value={value.accountId ?? 'code'}
          onValue={(v) => {
            onValue({ code: '', accountId: v === 'code' ? null : v });
            const account = own.find((c) => c.id === v);
            if (account) onAmount(account.balance);
          }}
          options={[
            ...own.map((c) => ({ value: c.id, label: t(`pos.credit_kind.${c.kind}` as 'pos.credit_kind.goodwill'), hint: t('pos.balance', { amount: money(c.balance) }) })),
            { value: 'code', label: t('pos.gift_code') },
          ]}
        />
      )}
      {value.accountId === null && (
        <Field label={t('pos.gift_code')} hint={t('pos.gift_code_hint')} needed={value.code.trim().length < 8 && t('common.wrong.short', { n: 8 })}>
          <Input
            autoComplete="off"
            autoCapitalize="characters"
            className="font-mono"
            maxLength={40}
            value={value.code}
            onChange={(e) => onValue({ code: e.target.value, accountId: null })}
          />
        </Field>
      )}
      {value.accountId === null && <GiftLeft key={value.code} code={value.code} onAmount={onAmount} />}
    </>
  );
}

/** What is left behind a typed code, so the client can be told before anything is taken from it. */
function GiftLeft({ code, onAmount }: { code: string; onAmount(left: number): void }) {
  const { t, money } = useI18n();
  const branch = useBranch();
  const [asked, setAsked] = useState(false);
  const q = useQuery({ ...giftBalance(code), enabled: asked });
  const g = q.data;
  const here = g?.branchId === branch.id;
  const left = g?.usable && here ? g.balance : 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the amount is filled in once, when the answer is there
  useEffect(() => {
    if (left > 0) onAmount(left);
  }, [left]);
  return (
    <div className="-mt-2 grid justify-items-start gap-2">
      <Button type="button" variant="outline" disabled={!code.trim()} busy={q.isFetching} onClick={() => (asked ? void q.refetch() : setAsked(true))}>
        {t('pos.gift_check')}
      </Button>
      <div role="status">
        {g && !q.isFetching && (
          <p className="font-bold">{!g.usable ? t('pos.gift_blocked') : !here ? t('pos.gift_at', { branch: g.branch }) : t('pos.balance', { amount: money(g.balance) })}</p>
        )}
      </div>
      {q.error && !q.isFetching && <Failed error={q.error} />}
    </div>
  );
}

/** What to look for and the confirmation that it was seen. Shared by the till and deposits. */
export function MerchantCheck({
  channel,
  reference,
  onReference,
  seen,
  onSeen,
}: {
  channel: 'qris' | 'transfer' | 'card';
  reference: string;
  onReference(v: string): void;
  seen: boolean;
  onSeen(v: boolean): void;
}) {
  const { t } = useI18n();
  return (
    <>
      <Field label={t(`pos.${channel}_reference`)} hint={t(`pos.${channel}_reference_hint`)} needed={reference.trim().length < 4 && t('common.wrong.short', { n: 4 })}>
        <Input autoComplete="off" autoCapitalize="characters" maxLength={80} value={reference} onChange={(e) => onReference(e.target.value)} />
      </Field>
      <Checkbox label={t(`pos.${channel}_seen`)} hint={t('pos.seen_hint')} needed={!seen && t('booking.need_terms')} checked={seen} onCheckedChange={(v) => onSeen(v === true)} />
    </>
  );
}

export function VerifySheet({
  sale: s,
  tenderId,
  onClose,
  onGifts,
  onLate,
}: {
  sale: IssuedSale;
  tenderId: string;
  onClose(): void;
  onGifts(g: GiftCode[] | undefined): void;
  onLate(tenderId: string): void;
}) {
  const { t, money } = useI18n();
  const at = useOutletPath();
  const till = useTill();
  const p = s.allPayments.find((x) => x.id === tenderId);
  const [amount, setAmount] = useState<number | null>(p?.amount ?? null);
  const [reference, setReference] = useState('');
  const [seen, setSeen] = useState(false);
  const verify = useAction<Paid>({
    refresh: useMoneyKeys(),
    success: 'pos.payment_verified',
    onDone: (r) => {
      onClose();
      onGifts(r.gifts);
    },
  });
  if (!p) return null;
  const channel = p.channel as 'qris' | 'transfer' | 'card';
  return (
    <FormSheet
      title={t('pos.check_payment')}
      description={`${t(CHANNEL_LABEL[channel])}, ${money(p.amount)}`}
      action={t('pos.confirm_received')}
      busy={verify.busy}
      disabled={amount !== null && amount > s.totals.due}
      onClose={onClose}
      onSave={() => verify.run({ path: at(`sales/${s.id}/tenders/${p.id}/verify`), body: { reference: reference.trim(), amount, seenInMerchantRecord: true, version: s.version } })}
      extra={
        <Button variant="outline" onClick={onClose}>
          {t('pos.check_later')}
        </Button>
      }
    >
      {channel !== 'card' && (
        <Loaded query={till} rows={2}>
          {(d) =>
            channel === 'qris' ? (
              d.qris.payload ? (
                <MerchantQr payload={d.qris.payload} name={d.qris.name} />
              ) : (
                <Note>{t('pos.qr_missing')}</Note>
              )
            ) : (
              <p className="whitespace-pre-line rounded-lg bg-secondary px-4 py-3 text-secondary-foreground">{d.bankDetails || t('pos.bank_missing')}</p>
            )
          }
        </Loaded>
      )}
      <Field label={t('pos.amount_received')} error={amount && amount > s.totals.due ? t('pos.too_much') : undefined} needed={!amount && t('common.wrong.missing')}>
        <MoneyInput value={amount} onValue={setAmount} />
      </Field>
      {amount !== null && amount > s.totals.due && (
        <Note
          tone="attention"
          action={
            <Button variant="outline" onClick={() => onLate(p.id)}>
              {t('pos.late_save')}
            </Button>
          }
        >
          {t('pos.too_much_late')}
        </Note>
      )}
      <MerchantCheck channel={channel} reference={reference} onReference={setReference} seen={seen} onSeen={setSeen} />
    </FormSheet>
  );
}
