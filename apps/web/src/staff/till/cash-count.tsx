import type { Currency } from '@tbl/domain';
import { ChevronDown } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { Field, Input, MoneyInput } from '@/components/ui';
import { useI18n } from '@/lib/i18n';

/** The notes and coins people pay with, in the smallest unit of the currency. */
const PIECES: Record<Currency, readonly number[]> = {
  IDR: [100_000, 50_000, 20_000, 10_000, 5000, 2000, 1000, 500, 200, 100],
  MYR: [10_000, 5000, 2000, 1000, 500, 100, 50, 20, 10, 5],
};

/** Cash in the drawer: the sum as one amount, or how many there are of each note and coin. */
export function CashCount({
  label,
  hint,
  needed,
  value,
  onValue,
}: {
  label: string;
  hint?: ReactNode;
  needed?: string | false;
  value: number | null;
  onValue(v: number | null): void;
}) {
  const { t, money, currency } = useI18n();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [counts, setCounts] = useState<Record<number, string>>({});
  const set = (piece: number, text: string) => {
    const next = { ...counts, [piece]: text.replace(/\D/g, '').slice(0, 4) };
    setCounts(next);
    onValue(Object.values(next).some(Boolean) ? PIECES[currency].reduce((sum, p) => sum + p * Number(next[p] ?? 0), 0) : null);
  };
  return (
    <div className="grid gap-2">
      <Field label={label} hint={hint} needed={needed}>
        <MoneyInput
          value={value}
          onValue={(v) => {
            // A sum typed by hand no longer belongs to the pieces below.
            setCounts({});
            onValue(v);
          }}
        />
      </Field>
      <details className="group" onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 underline underline-offset-4 [&::-webkit-details-marker]:hidden">
          {t('pos.by_piece')}
          <ChevronDown className="size-5 shrink-0 transition-transform group-open:rotate-180" aria-hidden />
        </summary>
        {open && (
          <ul aria-label={t('pos.by_piece')} className="tabular grid gap-2 pt-1">
            {PIECES[currency].map((p) => (
              <li key={p} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <label htmlFor={`${id}-${p}`} className="w-22 whitespace-nowrap">
                  <span className="sr-only">{t('pos.pieces_of')}</span> {money(p)}
                </label>
                <Input
                  id={`${id}-${p}`}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="0"
                  className="w-16 text-right"
                  value={counts[p] ?? ''}
                  onChange={(e) => set(p, e.target.value)}
                />
                <span className="ml-auto max-sm:text-sm">{Number(counts[p] ?? 0) > 0 && money(p * Number(counts[p]))}</span>
              </li>
            ))}
            {Object.values(counts).some(Boolean) && (
              // On a phone the field above has scrolled away by the last coin.
              <li className="flex flex-wrap justify-between gap-x-3 border-t border-border pt-2 font-bold">
                <span>{t('common.total')}</span> {money(value ?? 0)}
              </li>
            )}
          </ul>
        )}
      </details>
    </div>
  );
}
