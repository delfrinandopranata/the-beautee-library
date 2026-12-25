import { CURRENCIES, moneyDigits } from '@tbl/domain';
import { CircleAlert } from 'lucide-react';
import { type ComponentProps, createContext, type ReactNode, useContext, useId, useState } from 'react';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';

const FieldContext = createContext<{ id: string; describedBy?: string; invalid: boolean } | null>(null);

/** Label, hint and error wired to the control inside. */
export function Field({
  label,
  hint,
  error,
  optional,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  optional?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const id = useId();
  const { t } = useI18n();
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('grid content-start gap-1.5', className)}>
      <label htmlFor={id} className="font-bold">
        {label} {optional && <span className="font-normal text-muted-foreground">({t('common.optional')})</span>}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      <FieldContext.Provider value={{ id, invalid: Boolean(error), ...(describedBy ? { describedBy } : {}) }}>{children}</FieldContext.Provider>
      {error && (
        <p id={`${id}-error`} className="flex items-start gap-1.5 text-sm font-bold text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {error}
        </p>
      )}
    </div>
  );
}

function useControl() {
  const f = useContext(FieldContext);
  return f ? { id: f.id, 'aria-describedby': f.describedBy, 'aria-invalid': f.invalid || undefined } : {};
}

const control =
  'min-h-11 w-full min-w-0 rounded-md border border-input bg-card px-3 py-2 text-base text-foreground placeholder:text-muted-foreground disabled:bg-muted disabled:opacity-70 aria-invalid:border-2 aria-invalid:border-destructive';

/** For codes, numbers and addresses that a phone must leave exactly as typed: no capital, correction or suggestion. */
export const asTyped = { autoCapitalize: 'none', autoCorrect: 'off', autoComplete: 'off', spellCheck: false } as const;

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return <input {...useControl()} className={cn(control, className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return <textarea {...useControl()} rows={3} className={cn(control, 'resize-y', className)} {...props} />;
}

/** The platform's own picker: familiar on phones and fully accessible. */
export function Select({ className, ...props }: ComponentProps<'select'>) {
  return <select {...useControl()} className={cn(control, 'pr-8', className)} {...props} />;
}

/** An amount in the salon's currency. Rupiah has no decimals, ringgit takes sen. */
export function MoneyInput({
  value,
  onValue,
  className,
  ...props
}: Omit<ComponentProps<'input'>, 'value' | 'onChange'> & { value: number | null; onValue(v: number | null): void }) {
  const { currency } = useI18n();
  const { symbol, decimals, group, point } = CURRENCIES[currency];
  // With decimals the text is kept as typed, because "12." is on its way to "12.50".
  const [typed, setTyped] = useState<string | null>(null);
  const shown = value === null ? '' : moneyDigits(value, currency);
  const read = (text: string): number | null => {
    if (!decimals) return Number(text.replace(/\D/g, '').slice(0, 10)) || (/\d/.test(text) ? 0 : null);
    const [whole = '', part = ''] = text.replaceAll(group, '').split(point);
    return whole || part ? Number(whole || 0) * 10 ** decimals + Number(part.padEnd(decimals, '0')) : null;
  };
  return (
    <div className="relative">
      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted-foreground" aria-hidden>
        {symbol}
      </span>
      <Input
        inputMode={decimals ? 'decimal' : 'numeric'}
        autoComplete="off"
        {...props}
        className={cn('tabular pl-11', className)}
        value={typed !== null && read(typed) === value ? typed : shown}
        onChange={(e) => {
          let text = e.target.value;
          if (decimals) {
            // Commas group thousands here, so only the point starts the sen.
            text = text.replace(/[^\d.]/g, '');
            const dot = text.indexOf(point);
            if (dot >= 0)
              text = `${text.slice(0, dot).slice(0, 8)}${point}${text
                .slice(dot + 1)
                .replaceAll(point, '')
                .slice(0, decimals)}`;
            else text = text.slice(0, 8);
          }
          setTyped(decimals ? text : null);
          onValue(read(text));
        }}
        onBlur={(e) => {
          setTyped(null);
          props.onBlur?.(e);
        }}
      />
    </div>
  );
}
