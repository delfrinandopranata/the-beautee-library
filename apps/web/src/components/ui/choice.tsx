import { Check, CircleAlert } from 'lucide-react';
import { Checkbox as C, RadioGroup as R, Switch as S } from 'radix-ui';
import { type ComponentProps, type ReactNode, useContext, useId } from 'react';
import { cn } from '@/lib/cn';
import { Refused } from './field.tsx';

export function Checkbox({
  label,
  hint: usual,
  needed,
  className,
  ...props
}: ComponentProps<typeof C.Root> & {
  label: ReactNode;
  hint?: ReactNode;
  /** What to say when the form is sent while this is not ticked. Nothing while it is. */
  needed?: string | false;
}) {
  const id = useId();
  const said = useContext(Refused) && needed;
  const hint = said ? <span className="font-bold text-destructive">{said}</span> : usual;
  return (
    <div className={cn('flex min-h-11 items-start gap-3 py-2 has-disabled:text-muted-foreground', className)} data-needed={needed ? '' : undefined}>
      <C.Root
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        aria-invalid={said ? true : undefined}
        className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-sm border-2 border-input bg-card data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground disabled:opacity-50"
        {...props}
      >
        <C.Indicator>
          <Check className="size-4" strokeWidth={3} aria-hidden />
        </C.Indicator>
      </C.Root>
      <div>
        <label htmlFor={id} className="cursor-pointer">
          {label}
        </label>
        {hint && (
          <p id={`${id}-hint`} className="text-sm text-muted-foreground">
            {hint}
          </p>
        )}
      </div>
    </div>
  );
}

export function Switch({ label, hint, className, ...props }: ComponentProps<typeof S.Root> & { label: ReactNode; hint?: ReactNode }) {
  const id = useId();
  return (
    <div className={cn('flex min-h-11 items-center justify-between gap-4 py-2 has-disabled:text-muted-foreground', className)}>
      <div>
        <label htmlFor={id} className="cursor-pointer font-bold">
          {label}
        </label>
        {hint && (
          <p id={`${id}-hint`} className="text-sm text-muted-foreground">
            {hint}
          </p>
        )}
      </div>
      <S.Root
        id={id}
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="relative h-7 w-12 shrink-0 rounded-full border-2 border-input bg-muted transition-colors data-[state=checked]:border-primary data-[state=checked]:bg-primary disabled:opacity-50"
        {...props}
      >
        <S.Thumb className="block size-5 translate-x-0.5 rounded-full bg-input transition-transform data-[state=checked]:translate-x-5.5 data-[state=checked]:bg-primary-foreground" />
      </S.Root>
    </div>
  );
}

export interface Option<V extends string> {
  value: V;
  label: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}

/** Single choice as tappable rows or chips. Selection shows a tick, not only a colour. */
export function Choices<V extends string>({
  label,
  options,
  value,
  onValue,
  needed,
  layout = 'rows',
  className,
}: {
  label: string;
  options: readonly Option<V>[];
  value: V | null;
  onValue(v: V): void;
  /** What to say when the form is sent while nothing is chosen. Nothing once something is. */
  needed?: string | false;
  layout?: 'rows' | 'chips';
  className?: string;
}) {
  const id = useId();
  const said = useContext(Refused) && needed;
  return (
    <R.Root
      aria-label={label}
      aria-describedby={said ? id : undefined}
      aria-invalid={said ? true : undefined}
      data-needed={needed ? '' : undefined}
      value={value ?? ''}
      onValueChange={(v) => onValue(v as V)}
      className={cn(layout === 'chips' ? 'flex flex-wrap gap-2' : 'grid gap-2', className)}
    >
      {said && (
        <p id={id} className="flex w-full items-start gap-1.5 text-sm font-bold text-destructive">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {said}
        </p>
      )}
      {options.map((o) => (
        <R.Item
          key={o.value}
          value={o.value}
          disabled={o.disabled ?? false}
          className={cn(
            'group flex min-h-11 items-center gap-2 border border-input bg-card text-left transition-colors hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-secondary data-[state=checked]:shadow-[inset_0_0_0_1px_var(--primary)]',
            layout === 'chips' ? 'rounded-full px-4 py-2' : 'rounded-lg px-4 py-3',
          )}
        >
          <Check className="hidden size-4 shrink-0 text-primary group-data-[state=checked]:block" strokeWidth={3} aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block font-bold">{o.label}</span>
            {o.hint && <span className="block text-sm text-muted-foreground">{o.hint}</span>}
          </span>
        </R.Item>
      ))}
    </R.Root>
  );
}
