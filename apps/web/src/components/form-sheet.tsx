import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { Button, Refused, Sheet } from '@/components/ui';
import { firstWrong } from '@/lib/first-wrong';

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
  onClose,
  onSave,
  children,
  extra,
  side,
  wide,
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
  side?: 'right' | 'center';
  wide?: boolean;
}) {
  const id = useId();
  const [refused, setRefused] = useState(false);
  const send = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    e.stopPropagation();
    // Asking the fields makes each one with a mistake show its own message.
    const valid = e.currentTarget.checkValidity();
    if (valid && !e.currentTarget.querySelector('[data-needed]')) return onSave();
    setRefused(true);
    firstWrong(e.currentTarget);
  };
  return (
    <Sheet
      open
      onOpenChange={(o) => !o && onClose()}
      title={title}
      {...(side ? { side } : {})}
      {...(wide ? { wide } : {})}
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
      <form id={id} noValidate className="grid grid-cols-[minmax(0,1fr)] gap-5" onSubmit={send}>
        <Refused value={refused}>{children}</Refused>
      </form>
    </Sheet>
  );
}
