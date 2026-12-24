import { X } from 'lucide-react';
import { AlertDialog as A, Dialog as D } from 'radix-ui';
import { type ReactNode, useRef } from 'react';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { Button } from './button.tsx';

const backdrop = 'fixed inset-0 z-40 bg-[#2c1524]/60 animate-[fade-in_.15s]';

let lastOpener: HTMLElement | null = null;

/**
 * Most panels are opened by a button that Radix does not know about, so the opener is remembered here.
 * If it is gone by then, for example after its row was removed, focus goes to the page heading.
 */
function useReturnFocus() {
  const opener = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: () => {
      const active = document.activeElement;
      // A panel that takes over from its own loading panel finds nothing focused, so it inherits that panel's opener.
      opener.current = active instanceof HTMLElement && active !== document.body ? active : lastOpener;
      lastOpener = opener.current;
    },
    onCloseAutoFocus: (e: Event) => {
      e.preventDefault();
      if (lastOpener === opener.current) lastOpener = null;
      const back = opener.current?.isConnected ? opener.current : document.querySelector<HTMLElement>('main h1');
      back?.focus({ preventScroll: true });
    },
  };
}

/**
 * A sheet from the bottom on phones and a panel at the side or centre on larger screens.
 * Focus is trapped inside and returns to the control that opened it.
 */
export function Sheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  side = 'right',
  wide,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  side?: 'right' | 'center';
  wide?: boolean;
}) {
  const { t } = useI18n();
  const focus = useReturnFocus();
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className={backdrop} />
        <D.Content
          {...focus}
          {...(description ? {} : { 'aria-describedby': undefined })}
          className={cn(
            'fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col rounded-t-xl border border-border bg-card text-card-foreground animate-[sheet-up_.18s_ease-out] focus:outline-none',
            side === 'right'
              ? 'md:inset-y-0 md:left-auto md:right-0 md:max-h-none md:w-[28rem] md:rounded-none md:rounded-l-xl'
              : 'md:inset-x-auto md:bottom-auto md:left-1/2 md:top-1/2 md:max-h-[88dvh] md:w-[32rem] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-xl md:animate-[fade-in_.15s]',
            wide && 'md:w-[44rem]',
          )}
        >
          <header className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
            <div className="min-w-0">
              <D.Title className="text-2xl">{title}</D.Title>
              {description && <D.Description className="mt-1 text-muted-foreground">{description}</D.Description>}
            </div>
            <D.Close asChild>
              <Button variant="ghost" size="icon" className="-mr-2 -mt-1" aria-label={t('common.close')}>
                <X aria-hidden />
              </Button>
            </D.Close>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">{children}</div>
          {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-border px-5 pb-safe pt-3">{footer}</footer>}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/** Ask before something that cannot be taken back. The button repeats the action by name. */
export function Confirm({
  open,
  onOpenChange,
  title,
  body,
  action,
  onConfirm,
  busy,
  destructive = true,
  children,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: ReactNode;
  body: ReactNode;
  action: ReactNode;
  onConfirm(): void;
  busy?: boolean;
  destructive?: boolean;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const focus = useReturnFocus();
  return (
    <A.Root open={open} onOpenChange={onOpenChange}>
      <A.Portal>
        <A.Overlay className={backdrop} />
        <A.Content
          {...focus}
          className="fixed left-1/2 top-1/2 z-50 max-h-[90dvh] w-[min(92vw,28rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-card p-5 text-card-foreground"
        >
          <A.Title className="text-2xl">{title}</A.Title>
          <A.Description asChild>
            <div className="mt-2 text-muted-foreground">{body}</div>
          </A.Description>
          {children && <div className="mt-4">{children}</div>}
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <A.Cancel asChild>
              <Button variant="outline">{t('common.back')}</Button>
            </A.Cancel>
            <Button variant={destructive ? 'destructive' : 'default'} busy={busy ?? false} onClick={onConfirm}>
              {action}
            </Button>
          </div>
        </A.Content>
      </A.Portal>
    </A.Root>
  );
}
