import { CircleAlert } from 'lucide-react';
import { type ComponentProps, createContext, type ReactNode, useContext, useId } from 'react';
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

/** Whole rupiah with a numeric keypad. */
export function MoneyInput({
  value,
  onValue,
  className,
  ...props
}: Omit<ComponentProps<'input'>, 'value' | 'onChange'> & { value: number | null; onValue(v: number | null): void }) {
  const { number } = useI18n();
  return (
    <div className="relative">
      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted-foreground" aria-hidden>
        Rp
      </span>
      <Input
        inputMode="numeric"
        autoComplete="off"
        className={cn('tabular pl-10', className)}
        value={value === null ? '' : number(value)}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, '').slice(0, 10);
          onValue(digits ? Number(digits) : null);
        }}
        {...props}
      />
    </div>
  );
}
