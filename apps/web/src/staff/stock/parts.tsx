import { toLocal } from '@tbl/domain';
import { type ReactNode, useContext, useId, useState } from 'react';
import { Link } from 'react-router';
import { Missing } from '@/components/mistakes';
import { Field, Input, Refused } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { ScanButton } from './scan.tsx';

export type Unit = 'ml' | 'g' | 'pc';
export type ProductKind = 'retail' | 'backbar' | 'sample' | 'supply';
export const KINDS: readonly ProductKind[] = ['retail', 'backbar', 'sample', 'supply'];

export interface Product {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  kind: ProductKind;
  baseUnit: Unit;
  packSize: number;
  price: number | null;
  /** A price that starts later. */
  nextPrice: number | null;
  nextPriceAt: number | null;
  lotTracked: boolean;
  status: 'active' | 'retired';
  version: number;
  usable: number;
  held: number;
  nextExpiry: string | null;
  reorderAt: number | null;
  arriving: number;
  /** Still due on open orders, approved or not. */
  ordered: number;
  low: boolean;
}
export interface AttentionLot {
  id: string;
  code: string;
  expiresOn: string | null;
  state: 'ok' | 'quarantine' | 'recalled';
  qty: number;
  productId: string;
  name: string;
  baseUnit: Unit;
}
export interface ProductList {
  today: string;
  products: Product[];
  attention: AttentionLot[];
}

/** Low, and what is ordered or on the way will not lift it above its reorder level. */
export const toOrder = (p: Product) => p.low && p.usable + p.arriving + p.ordered <= (p.reorderAt ?? 0);

/** The date on the wall of the outlet, whatever the device says. */
export const useToday = () => toLocal(Math.floor(Date.now() / 1000), useBranch().timeZone).date;

/** "965 ml", and for whole packs "9 packs and 65 ml" where it helps to see them on the shelf. */
export function useAmount() {
  const { t, number } = useI18n();
  const amount = (qty: number, unit: Unit) => `${number(qty)} ${t(`stock.unit.${unit}`)}`;
  const packs = (qty: number, unit: Unit, size: number) => {
    const full = Math.floor(qty / size);
    const loose = qty % size;
    if (size === 1 || full === 0) return amount(qty, unit);
    const whole = t('stock.packs', { n: full });
    return loose ? t('stock.packs_and', { packs: whole, loose: amount(loose, unit) }) : whole;
  };
  return { amount, packs };
}

/** A plain list with hairlines, denser than cards. */
export function List({ children, label, className }: { children: ReactNode; label?: string; className?: string }) {
  return (
    <ul aria-label={label} className={cn('divide-y divide-border overflow-hidden rounded-xl border border-border bg-card', className)}>
      {children}
    </ul>
  );
}

/** `amount` stays at the right of every row, so a column of figures can be read at a glance. What else is at the end goes below the title on a phone. */
export function LinkRow({ to, title, detail, end, amount }: { to: string; title: ReactNode; detail?: ReactNode; end?: ReactNode; amount?: ReactNode }) {
  return (
    <li>
      <Link to={to} className="flex min-h-14 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 hover:bg-secondary">
        <span className={cn('min-w-0 flex-1', amount ? 'basis-32' : 'basis-44')}>
          <span className="block font-bold">{title}</span>
          {detail && <span className="block text-sm text-muted-foreground">{detail}</span>}
        </span>
        {end && <span className={cn('flex flex-wrap items-center gap-2 empty:hidden', amount && 'order-last basis-full sm:order-none sm:basis-auto')}>{end}</span>}
        {amount && <span className="tabular ml-auto text-right font-bold">{amount}</span>}
      </Link>
    </li>
  );
}

/**
 * `amount` is for rows that end in money: it stays beside the title on a phone, and on the right when it does not fit there.
 * `figure` is that money on its own, for rows that also have a mark or buttons. Those go below it on a phone.
 */
export function Row({
  title,
  detail,
  end,
  amount,
  figure,
  children,
}: {
  title: ReactNode;
  detail?: ReactNode;
  end?: ReactNode;
  amount?: boolean;
  figure?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="px-4 py-3">
      <div className={cn('flex flex-wrap justify-between gap-x-4 gap-y-2', amount ? 'items-center' : 'items-start')}>
        <div className={cn('min-w-0 flex-1', amount || figure ? 'basis-32' : 'basis-44')}>
          <p className="font-bold">{title}</p>
          {detail && <div className="text-sm text-muted-foreground">{detail}</div>}
        </div>
        {end && (
          <div className={cn('flex flex-wrap items-center gap-2 empty:hidden', amount && 'ml-auto justify-end', figure && 'order-last basis-full sm:order-none sm:basis-auto')}>
            {end}
          </div>
        )}
        {figure && <div className="tabular ml-auto text-right font-bold">{figure}</div>}
      </div>
      {children}
    </li>
  );
}

export function Section({ title, hint, action, children, className }: { title: ReactNode; hint?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('mb-8', className)}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2>{title}</h2>
          {hint && <p className="mt-1 max-w-prose text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="mb-1 inline-flex min-h-11 min-w-11 items-center underline underline-offset-4">
      {children}
    </Link>
  );
}

const digits = (v: string) => v.replace(/\D/g, '').slice(0, 8);

/** A whole number with its unit written behind it. */
export function NumberInput({
  value,
  onValue,
  unit,
  className,
  ...props
}: {
  value: number | null;
  onValue(v: number | null): void;
  unit?: string;
  className?: string;
  required?: boolean;
  'aria-label'?: string;
}) {
  return (
    <div className={cn('flex items-center gap-2', className)}>
      <Input
        inputMode="numeric"
        autoComplete="off"
        className="tabular max-w-32"
        value={value ?? ''}
        onChange={(e) => {
          const d = digits(e.target.value);
          onValue(d === '' ? null : Number(d));
        }}
        {...props}
      />
      {unit && <span aria-hidden>{unit}</span>}
    </div>
  );
}

/** Staff see bottles and tubes, so a quantity is full packs plus what is left in an open one. */
export function AmountInput({
  label,
  value,
  onValue,
  unit,
  packSize,
  hint,
  needed,
}: {
  label: string;
  value: number | null;
  onValue(v: number | null): void;
  unit: Unit;
  packSize: number;
  hint?: ReactNode;
  /** What to say when the form is sent without an amount. */
  needed?: string | false;
}) {
  const { t } = useI18n();
  const said = useContext(Refused) && needed;
  const { amount } = useAmount();
  const id = useId();
  const [parts, setParts] = useState(() => (value === null ? { full: null, loose: null } : { full: Math.floor(value / packSize), loose: value % packSize || null }) as Parts);
  const change = (next: Parts) => {
    setParts(next);
    onValue(next.full === null && next.loose === null ? null : (next.full ?? 0) * packSize + (next.loose ?? 0));
  };
  if (packSize === 1)
    return (
      <Field label={label} hint={hint} needed={needed}>
        <NumberInput value={value} onValue={onValue} unit={t(`stock.unit.${unit}`)} />
      </Field>
    );
  return (
    <fieldset className="grid gap-1.5" aria-describedby={[hint && id, said && `${id}-error`].filter(Boolean).join(' ') || undefined} data-needed={needed ? '' : undefined}>
      <legend className="mb-1.5 font-bold">{label}</legend>
      {said && <Missing id={`${id}-error`}>{said}</Missing>}
      {hint && (
        <p id={id} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        <NumberInput
          aria-label={`${label}: ${t('stock.full_packs', { size: amount(packSize, unit) })}`}
          value={parts.full}
          onValue={(full) => change({ ...parts, full })}
          unit={t('stock.full_packs', { size: amount(packSize, unit) })}
        />
        <NumberInput
          aria-label={`${label}: ${t('stock.loose', { unit: t(`stock.unit.${unit}`) })}`}
          value={parts.loose}
          onValue={(loose) => change({ ...parts, loose })}
          unit={t('stock.loose', { unit: t(`stock.unit.${unit}`) })}
        />
      </div>
    </fieldset>
  );
}
interface Parts {
  full: number | null;
  loose: number | null;
}

/** A 12-digit code is the same as that code with a zero in front, and devices differ in which one they give. */
const plain = (code: string) => code.toLowerCase().replace(/^0(?=\d{12}$)/, '');
const isBarcode = (barcode: string, query: string) => barcode !== '' && plain(barcode) === plain(query);
export const matches = (p: { name: string; sku: string; barcode: string }, query: string) => {
  const q = query.trim().toLowerCase();
  return !q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q) || isBarcode(p.barcode, q);
};
export const exact = <P extends { sku: string; barcode: string }>(list: readonly P[], query: string) => {
  const q = query.trim().toLowerCase();
  return q ? list.find((p) => isBarcode(p.barcode, q) || p.sku.toLowerCase() === q) : undefined;
};

/** Find a product by name, code or barcode. A scanner types the barcode and presses Enter. */
export function ProductPicker<P extends { id: string; name: string; sku: string; barcode: string }>({
  products,
  onPick,
  label,
  hint,
}: {
  products: readonly P[];
  onPick(p: P): void;
  label: string;
  hint?: ReactNode;
}) {
  const { t } = useI18n();
  const [q, setQ] = useState('');
  const found = q.trim() ? products.filter((p) => matches(p, q)).slice(0, 8) : [];
  const take = (p: P) => {
    onPick(p);
    setQ('');
  };
  return (
    <div className="grid gap-2">
      <Field label={label} hint={hint ?? t('stock.scan_hint')}>
        <Input
          type="search"
          autoComplete="off"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const hit = exact(products, q) ?? (found.length === 1 ? found[0] : undefined);
            if (hit) take(hit);
          }}
        />
      </Field>
      <ScanButton
        className="justify-self-start"
        onCode={(code) => {
          const hit = exact(products, code);
          if (hit) take(hit);
          else setQ(code);
        }}
      />
      <div role="status">
        {q.trim() && found.length === 0 && <p className="text-muted-foreground">{t('stock.nothing_found')}</p>}
        {found.length > 0 && (
          <List label={t('stock.results')}>
            {found.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => take(p)} className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 px-4 py-2 text-left hover:bg-secondary">
                  <span className="font-bold">{p.name}</span>
                  <span className="text-sm text-muted-foreground">{p.sku}</span>
                </button>
              </li>
            ))}
          </List>
        )}
      </div>
    </div>
  );
}
