import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { type DraftSale, percent } from './data.ts';

/** The sum of a sale, line by line, in the order it is worked out. */
export function Totals({
  totals: s,
  deposit = 0,
  paid,
  promo,
  membership,
}: {
  totals: Omit<DraftSale['totals'], 'deposit'> & { writtenOff?: number };
  deposit?: number;
  paid?: number;
  promo?: { code: string; amount: number } | null;
  membership?: { title: Bilingual; bps: number } | null;
}) {
  const { t, money, number, pick } = useI18n();
  const rows: { key: string; label: ReactNode; value: number; strong?: boolean }[] = [{ key: 'subtotal', label: t('pos.subtotal'), value: s.subtotal }];
  if (s.discount > 0) rows.push({ key: 'discount', label: t('pos.discount'), value: -s.discount });
  if (s.serviceCharge > 0 && !s.taxInclusive) rows.push({ key: 'service', label: t('pos.service_charge', { rate: percent(s.serviceBps, number) }), value: s.serviceCharge });
  if (s.tax > 0 && !s.taxInclusive) rows.push({ key: 'tax', label: t('pos.tax', { rate: percent(s.taxBps, number) }), value: s.tax });
  if (s.tip > 0) rows.push({ key: 'tip', label: t('pos.tip'), value: s.tip });
  rows.push({ key: 'total', label: t('common.total'), value: s.total, strong: true });
  if (s.prepaid > 0) rows.push({ key: 'prepaid', label: t('pos.prepaid'), value: -s.prepaid });
  if (deposit > 0) rows.push({ key: 'deposit', label: t('pos.deposit'), value: -deposit });
  if (paid) rows.push({ key: 'paid', label: t('pos.paid'), value: -paid });
  if (s.writtenOff) rows.push({ key: 'written_off', label: t('pos.written_off'), value: -s.writtenOff });
  rows.push({ key: 'due', label: t('pos.due'), value: s.due, strong: true });
  return (
    <>
      <dl className="tabular grid gap-1.5">
        {rows.map((r) => (
          <div
            key={r.key}
            className={cn('flex flex-wrap items-baseline justify-between gap-x-4', r.strong && 'border-t border-border pt-1.5 font-bold', r.key === 'due' && 'text-xl')}
          >
            <dt>{r.label}</dt>
            <dd>{r.value < 0 ? `−${money(-r.value)}` : money(r.value)}</dd>
          </div>
        ))}
      </dl>
      {s.serviceCharge > 0 && s.taxInclusive && (
        <p className="mt-3 text-sm text-muted-foreground">{t('pos.service_inside', { rate: percent(s.serviceBps, number), amount: money(s.serviceCharge) })}</p>
      )}
      {s.tax > 0 && s.taxInclusive && <p className="mt-3 text-sm text-muted-foreground">{t('pos.tax_inside', { rate: percent(s.taxBps, number), amount: money(s.tax) })}</p>}
      {promo && <p className="mt-2 text-sm text-muted-foreground">{t('pos.promo_used', { code: promo.code, amount: money(promo.amount) })}</p>}
      {membership && <p className="mt-2 text-sm text-muted-foreground">{t('pos.member_price', { plan: pick(membership.title), rate: percent(membership.bps, number) })}</p>}
    </>
  );
}
