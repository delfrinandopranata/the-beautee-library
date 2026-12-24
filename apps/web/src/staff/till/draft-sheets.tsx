import { Trash2 } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { Button, Choices, Field, Input, Loaded, MoneyInput, Note, Select, Sheet } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { type CartDiscount, type DraftLine, onSubmit, type Share, toBps, useItems } from './data.ts';

/** A small form in a sheet with one button that names what happens. */
export function FormSheet({
  title,
  description,
  action,
  busy,
  disabled,
  onClose,
  onSave,
  children,
  extra,
}: {
  title: ReactNode;
  description?: ReactNode;
  action: ReactNode;
  busy: boolean;
  disabled?: boolean;
  onClose(): void;
  onSave(): void;
  children: ReactNode;
  extra?: ReactNode;
}) {
  const id = useId();
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={title}
      {...(description ? { description } : {})}
      footer={
        <>
          {extra}
          <Button type="submit" form={id} busy={busy} disabled={disabled}>
            {action}
          </Button>
        </>
      }
    >
      <form id={id} className="grid gap-5" onSubmit={onSubmit(onSave)}>
        {children}
      </form>
    </Sheet>
  );
}

export function DiscountSheet({
  item,
  manager,
  busy,
  onClose,
  onSave,
}: {
  item: DraftLine | null;
  manager: boolean;
  busy: boolean;
  onClose(): void;
  onSave(d: CartDiscount): void;
}) {
  const { t, pick, currency } = useI18n();
  const [type, setType] = useState<'fixed' | 'percent'>('fixed');
  const [amount, setAmount] = useState<number | null>(null);
  const [rate, setRate] = useState('');
  const [reason, setReason] = useState('');
  const value = type === 'fixed' ? amount : toBps(rate);
  return (
    <FormSheet
      title={t('pos.add_discount')}
      description={item ? pick(item.title) : t('pos.discount_all')}
      action={t(manager ? 'pos.give_discount' : 'pos.request_discount')}
      busy={busy}
      disabled={!value || !reason.trim()}
      onClose={onClose}
      onSave={() => value && onSave({ id: crypto.randomUUID(), lineKey: item?.key ?? null, type, value, reason: reason.trim() })}
    >
      <Choices
        layout="chips"
        label={t('pos.discount_type')}
        value={type}
        onValue={(v) => setType(v)}
        options={[
          { value: 'fixed', label: t(`currency.${currency}`) },
          { value: 'percent', label: t('pos.in_percent') },
        ]}
      />
      {type === 'fixed' ? (
        <Field label={t('common.amount')}>
          <MoneyInput value={amount} onValue={setAmount} />
        </Field>
      ) : (
        <Field label={t('pos.percentage')}>
          <Input inputMode="decimal" autoComplete="off" className="max-w-32" value={rate} onChange={(e) => setRate(e.target.value)} />
        </Field>
      )}
      <Field label={t('common.reason')}>
        <Input maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      {!manager && <Note>{t('pos.ask_manager')}</Note>}
    </FormSheet>
  );
}

export function PromoSheet({ current, busy, onClose, onSave }: { current: string | null; busy: boolean; onClose(): void; onSave(code: string | null): void }) {
  const { t } = useI18n();
  const [code, setCode] = useState(current ?? '');
  return (
    <FormSheet
      title={t('pos.promo')}
      description={t('pos.promo_hint')}
      action={t('pos.promo_apply')}
      busy={busy}
      disabled={!code.trim()}
      onClose={onClose}
      onSave={() => onSave(code.trim())}
      extra={
        current && (
          <Button variant="outline" disabled={busy} onClick={() => onSave(null)}>
            {t('pos.promo_remove')}
          </Button>
        )
      }
    >
      <Field label={t('pos.promo_code')}>
        <Input maxLength={40} autoCapitalize="characters" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
      </Field>
    </FormSheet>
  );
}

export function TipSheet({
  tips,
  busy,
  onClose,
  onSave,
}: {
  tips: { staffId: string; amount: number }[];
  busy: boolean;
  onClose(): void;
  onSave(t: { staffId: string; amount: number }[]): void;
}) {
  const { t } = useI18n();
  const query = useItems();
  const [amounts, setAmounts] = useState<Record<string, number | null>>(() => Object.fromEntries(tips.map((x) => [x.staffId, x.amount])));
  return (
    <FormSheet
      title={t('pos.tip')}
      description={t('pos.tip_hint')}
      action={t('pos.tip_save')}
      busy={busy}
      onClose={onClose}
      onSave={() => onSave(Object.entries(amounts).flatMap(([staffId, amount]) => (amount ? [{ staffId, amount }] : [])))}
    >
      <Loaded query={query}>
        {(d) => (
          <div className="grid gap-4">
            {d.staff.map((p) => (
              <Field key={p.id} label={p.name}>
                <MoneyInput value={amounts[p.id] ?? null} onValue={(v) => setAmounts({ ...amounts, [p.id]: v })} />
              </Field>
            ))}
          </div>
        )}
      </Loaded>
    </FormSheet>
  );
}

/** Shares of one job. They count for commission and are kept on the invoice. */
export function SplitSheet({ line, busy, onClose, onSave }: { line: DraftLine; busy: boolean; onClose(): void; onSave(s: Share[]): void }) {
  const { t, pick } = useI18n();
  const query = useItems();
  const [shares, setShares] = useState<{ staffId: string; weight: string }[]>(() =>
    line.staff.length ? line.staff.map((s) => ({ staffId: s.staffId, weight: String(s.weight) })) : [{ staffId: '', weight: '1' }],
  );
  const set = (i: number, change: Partial<(typeof shares)[number]>) => setShares(shares.map((s, n) => (n === i ? { ...s, ...change } : s)));
  const clean = shares.filter((s) => s.staffId).map((s) => ({ staffId: s.staffId, weight: Number(s.weight) }));
  const valid = clean.every((s) => Number.isInteger(s.weight) && s.weight >= 1 && s.weight <= 10_000) && new Set(clean.map((s) => s.staffId)).size === clean.length;
  return (
    <FormSheet
      title={t('pos.who_worked')}
      description={pick(line.title)}
      action={t('pos.split_save')}
      busy={busy}
      disabled={!valid || (line.kind === 'service' && clean.length === 0)}
      onClose={onClose}
      onSave={() => onSave(clean)}
    >
      <p className="text-muted-foreground">{t('pos.split_hint')}</p>
      <Loaded query={query}>
        {(d) => (
          <div className="grid gap-4">
            {shares.map((s, i) => (
              <div key={String(i)} className="flex items-end gap-2">
                <Field label={t('pos.person')} className="min-w-0 flex-1">
                  <Select value={s.staffId} onChange={(e) => set(i, { staffId: e.target.value })}>
                    <option value="">{t('pos.nobody')}</option>
                    {d.staff.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label={t('pos.share')} className="w-24">
                  <Input inputMode="numeric" value={s.weight} onChange={(e) => set(i, { weight: e.target.value.replace(/\D/g, '').slice(0, 5) })} />
                </Field>
                <Button variant="ghost" size="icon" aria-label={t('common.remove')} disabled={shares.length === 1} onClick={() => setShares(shares.filter((_, n) => n !== i))}>
                  <Trash2 aria-hidden />
                </Button>
              </div>
            ))}
            {shares.length < 8 && (
              <div>
                <Button variant="outline" onClick={() => setShares([...shares, { staffId: '', weight: '1' }])}>
                  {t('pos.add_person')}
                </Button>
              </div>
            )}
          </div>
        )}
      </Loaded>
    </FormSheet>
  );
}
