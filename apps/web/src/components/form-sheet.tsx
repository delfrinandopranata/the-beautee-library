import { type FormEvent, type ReactNode, useId, useRef, useState } from 'react';
import { Button, Refused, Sheet } from '@/components/ui';
import { firstWrong } from '@/lib/first-wrong';

/** Goes on only when nothing in the form is `needed` or wrong. Otherwise each such place says so and the first one takes the focus. */
export function useCheck() {
  const [refused, setRefused] = useState(false);
  const check = (form: HTMLFormElement, go: () => void) => {
    // Asking the fields makes each one with a mistake show its own message.
    const valid = form.checkValidity();
    const wrong = !valid || form.querySelector('[data-needed]') !== null;
    setRefused(wrong);
    if (wrong) firstWrong(form);
    else go();
  };
  const onSubmit = (go: (other: boolean) => void) => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const by = (e.nativeEvent as SubmitEvent).submitter;
    check(e.currentTarget, () => go(by?.getAttribute('name') === 'other'));
  };
  return { refused, check, onSubmit };
}

/**
 * A small form on a page, with its own submit button inside. It says what is missing in the same way as `FormSheet`.
 * A second submit button with the name "other" saves with `other` set.
 */
export function SmallForm({ onSave, className, children }: { onSave(other: boolean): void; className?: string; children: ReactNode }) {
  const { refused, onSubmit } = useCheck();
  return (
    <form noValidate className={className} onSubmit={onSubmit(onSave)}>
      <Refused value={refused}>{children}</Refused>
    </form>
  );
}

/**
 * A small form in a sheet with one button that names what happens. Sending it while a field says that it is `needed`
 * goes to that field. `disabled` is for a reason that already stands on the sheet.
 */
export function FormSheet({
  title,
  description,
  action,
  busy,
  disabled,
  destructive,
  onClose,
  onSave,
  other,
  children,
  extra,
  side,
  wide,
}: {
  title: ReactNode;
  description?: ReactNode;
  /** Nothing while there is nothing to send. */
  action: ReactNode;
  busy: boolean;
  disabled?: boolean;
  destructive?: boolean;
  onClose(): void;
  onSave(): void;
  /** A second way to send the same form, which asks for the same fields. */
  other?: { action: ReactNode; onSave(): void } | false;
  children: ReactNode;
  extra?: ReactNode;
  side?: 'right' | 'center';
  wide?: boolean;
}) {
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const { refused, check, onSubmit } = useCheck();
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={title}
      {...(side ? { side } : {})}
      {...(wide ? { wide } : {})}
      {...(description ? { description } : {})}
      footer={
        (extra || action) && (
          <>
            {extra}
            {other && (
              <Button variant="outline" busy={busy} onClick={() => form.current && check(form.current, other.onSave)}>
                {other.action}
              </Button>
            )}
            {action && (
              <Button type="submit" form={id} busy={busy} disabled={disabled} {...(destructive ? { variant: 'destructive' as const } : {})}>
                {action}
              </Button>
            )}
          </>
        )
      }
    >
      <form ref={form} id={id} noValidate className="grid grid-cols-[minmax(0,1fr)] gap-5" onSubmit={onSubmit(() => onSave())}>
        <Refused value={refused}>{children}</Refused>
      </form>
    </Sheet>
  );
}
