import { X } from 'lucide-react';
import { AlertDialog as A, Dialog as D } from 'radix-ui';
import { type FormEvent, type MouseEvent, type ReactNode, type RefObject, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useBlocker } from 'react-router';
import { toast } from 'sonner';
import { isSending } from '@/lib/api';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { anyUnsaved, onUnsaved } from '@/lib/unsaved';
import { Button } from './button.tsx';

const backdrop = 'fixed inset-0 z-40 bg-[#2c1524]/60 animate-[fade-in_.15s]';

/** A press on the backdrop leaves focus where it was, so there is a place to return to. */
const stay = (e: MouseEvent) => e.preventDefault();

let lastOpener: HTMLElement | null = null;

/**
 * Most panels are opened by a button that Radix does not know about, so the opener is remembered here.
 * If it is gone by then, for example after its row was removed, focus goes to the opener of the panel behind, or to the page heading.
 */
function useReturnFocus() {
  const opener = useRef<HTMLElement | null>(null);
  const behind = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus: () => {
      const active = document.activeElement;
      // A panel that takes over from its own loading panel finds nothing focused, so it inherits that panel's opener.
      opener.current = active instanceof HTMLElement && active !== document.body ? active : lastOpener;
      behind.current = lastOpener === opener.current ? null : lastOpener;
      lastOpener = opener.current;
    },
    onCloseAutoFocus: (e: Event) => {
      e.preventDefault();
      if (lastOpener === opener.current) lastOpener = behind.current;
      const back = [opener.current, behind.current].find((x) => x?.isConnected) ?? document.querySelector<HTMLElement>('main h1');
      back?.focus({ preventScroll: true });
    },
  };
}

type Field = HTMLInputElement | HTMLTextAreaElement;

/** The fields a person wrote in, so a tap beside the panel does not throw their words away. A search is no work to lose. */
function useWritten(panel: RefObject<HTMLElement | null>) {
  const fields = useRef(new Set<Field>());
  return {
    onInput: (e: FormEvent<HTMLElement>) => {
      const x = e.target;
      if (!e.currentTarget.contains(x as Node)) return;
      if (x instanceof HTMLTextAreaElement || (x instanceof HTMLInputElement && /^(text|email|tel|url|number|password)$/.test(x.type) && x.role !== 'combobox'))
        fields.current.add(x);
    },
    // A field that is gone was saved or belonged to an earlier step.
    // Chosen answers are work as well. A form that asks for them says so itself.
    written: () => !!panel.current?.querySelector('[data-written]') || [...fields.current].some((x) => x.isConnected && x.value.trim() !== ''),
  };
}

/**
 * On a phone, back is the way out of whatever covers the page, so it closes the panel and the page stays.
 * A step back within the same page is let through: some panels are part of the address and close by it.
 * The router asks only the newest blocker, which is the panel on top.
 */
function BackCloses({ onBack }: { onBack(): void }) {
  const blocker = useBlocker(({ currentLocation, nextLocation, historyAction }) => historyAction === 'POP' && currentLocation.pathname !== nextLocation.pathname);
  const back = useRef(onBack);
  useEffect(() => {
    back.current = onBack;
  });
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    blocker.reset();
    back.current();
  }, [blocker]);
  return null;
}

/**
 * A sheet from the bottom on phones and a panel at the side or centre on larger screens.
 * Focus is trapped inside and returns to the control that opened it. On a short screen or in very large text its heading scrolls away and only the buttons stay.
 * Escape, a tap beside it and the back button ask first once something was written. The close button is meant, so it closes.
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
  const [asking, ask] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const { onInput, written } = useWritten(content);
  /** Closing does not take a change back, and its answer could then close the next panel. So it waits for the answer. */
  const saving = () => {
    if (!isSending() || !content.current?.querySelector('button[aria-busy=true]')) return false;
    toast.info(t('common.still_saving'), { id: 'still-saving' });
    return true;
  };
  const close = () => {
    if (!saving()) onOpenChange(false);
  };
  const keep = (e: Event) => {
    if (e.defaultPrevented || !written()) return;
    e.preventDefault();
    if (!saving()) ask(true);
  };
  return (
    <D.Root open={open} onOpenChange={(o) => (o ? onOpenChange(true) : close())}>
      <D.Portal>
        <D.Overlay className={backdrop} onMouseDown={stay} />
        <D.Content
          ref={content}
          {...focus}
          onInput={onInput}
          onEscapeKeyDown={keep}
          onPointerDownOutside={keep}
          {...(description ? {} : { 'aria-describedby': undefined })}
          className={cn(
            'fixed inset-x-0 bottom-0 z-50 flex max-h-[92dvh] flex-col rounded-t-xl border border-border bg-card text-card-foreground animate-[sheet-up_.18s_ease-out] focus:outline-none max-md:px-side short:overflow-y-auto short:scroll-pb-28',
            side === 'right'
              ? 'md:inset-y-0 md:left-auto md:right-0 md:pr-[env(safe-area-inset-right)] md:max-h-none md:w-[28rem] md:rounded-none md:rounded-l-xl'
              : 'md:inset-x-auto md:bottom-auto md:left-1/2 md:top-1/2 md:max-h-[88dvh] md:w-[32rem] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-xl md:animate-[fade-in_.15s]',
            wide && 'md:w-[44rem]',
          )}
        >
          <header className="flex flex-wrap items-start gap-x-4 gap-y-1 border-b border-border px-5 py-4 short:gap-x-2 short:py-2">
            <D.Title className="min-w-0 flex-1 text-[min(1.5rem,10.5vw)] leading-[1.33]">{title}</D.Title>
            <D.Close asChild>
              <Button variant="ghost" size="icon" className="-mr-2 -mt-1" aria-label={t('common.close')}>
                <X aria-hidden />
              </Button>
            </D.Close>
            {description && <D.Description className="basis-full text-muted-foreground">{description}</D.Description>}
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 short:flex-none short:overflow-visible">{children}</div>
          {footer && (
            <footer className="flex flex-wrap justify-end gap-2 border-t border-border bg-card px-5 pb-safe pt-3 short:sticky short:bottom-0 short:z-10 short:pt-2">
              {footer}
            </footer>
          )}
          <BackCloses onBack={() => (asking ? ask(false) : saving() ? undefined : written() ? ask(true) : onOpenChange(false))} />
          <Confirm
            open={asking}
            onOpenChange={ask}
            title={t('common.close_ask')}
            body={t('common.close_body')}
            action={t('common.close')}
            onConfirm={() => {
              ask(false);
              close();
            }}
          />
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
    // While the answer is on its way, going back would only look like taking the step back.
    <A.Root open={open} onOpenChange={(o) => (o || !busy || !isSending()) && onOpenChange(o)}>
      <A.Portal>
        {/* A question can be asked over a panel, so its backdrop covers that panel too. */}
        <A.Overlay className={cn(backdrop, 'z-50')} onMouseDown={stay} />
        <A.Content
          {...focus}
          className="fixed left-1/2 top-1/2 z-50 max-h-[90dvh] w-[min(92vw,28rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-card p-5 text-card-foreground"
        >
          <A.Title className="text-[min(1.5rem,10.5vw)] leading-[1.33]">{title}</A.Title>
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

/**
 * Ask before a page with unsaved work is left, by a link, the back button, a reload or a closed tab. A new address of the same page is let through.
 * The router asks only one guard, so an area of the app holds this once and its forms report with useUnsaved.
 */
export function LeaveGuard() {
  const { t } = useI18n();
  const when = useSyncExternalStore(onUnsaved, anyUnsaved);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => anyUnsaved() && currentLocation.pathname !== nextLocation.pathname);
  useEffect(() => {
    if (!when) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener('beforeunload', ask);
    return () => removeEventListener('beforeunload', ask);
  }, [when]);
  if (blocker.state !== 'blocked') return null;
  return (
    <Confirm open onOpenChange={() => blocker.reset()} title={t('common.leave_ask')} body={t('common.close_body')} action={t('common.leave')} onConfirm={() => blocker.proceed()} />
  );
}
