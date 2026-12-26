import { type ReactNode, useEffect, useRef, useState } from 'react';
import { Button, Failed, Loading } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { MOST_SHOWN, type Shown } from '@/lib/shown';
import { PageHeader } from './chrome.tsx';

/**
 * A guest page. Its direct children are the lines of the page: a header, or anything marked data-left,
 * takes the left page of a wide screen and the rest follows on the right.
 */
export function Spread({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('spread mx-auto w-full max-w-6xl px-5 py-8 pb-16 lg:pt-12', className)}>{children}</div>;
}

/** The question who is here got no answer. */
export function SessionFailed({ className }: { className?: string }) {
  const { failed, refresh } = useSession();
  return <Failed error={failed} onRetry={refresh} {...(className ? { className } : {})} />;
}

/**
 * A page whose heading comes from its data. The tab is named while it loads, and a failure still has
 * a heading and a way back, so it is announced like every other page.
 */
export function LoadedPage<D>({
  query,
  title,
  back,
  rows,
  children,
}: {
  query: { data: D | undefined; error: unknown; isPending: boolean; refetch(): unknown };
  title: string;
  back?: ReactNode;
  rows?: number;
  children(data: D): ReactNode;
}) {
  const waiting = query.data === undefined;
  useEffect(() => {
    if (waiting) document.title = `${title} | The Beautee Library`;
  }, [waiting, title]);
  if (query.data !== undefined) return <>{children(query.data)}</>;
  if (query.error)
    return (
      <>
        <PageHeader title={title} back={back} />
        <Failed error={query.error} onRetry={() => query.refetch()} />
      </>
    );
  return <Loading {...(rows ? { rows } : {})} />;
}

/** The page exists but what it was about does not. */
export function Missing({ title, children, back, action }: { title: string; children?: ReactNode; back?: ReactNode; action?: ReactNode }) {
  return (
    <div data-left>
      <PageHeader title={title} description={children} back={back} />
      {action}
    </div>
  );
}

/** Below a list that shows its first rows: a button for more of them and, once someone used it, that this was all. */
export function ShowMore({ more, busy, end, onMore }: { more: boolean; busy: boolean; end?: string; onMore(): void }) {
  const { t } = useI18n();
  const [asked, setAsked] = useState(false);
  const place = useRef<HTMLDivElement>(null);
  // The button is off while the rows load and may be gone afterwards, and either takes the focus away from someone at a keyboard.
  useEffect(() => {
    if (asked && !busy && document.activeElement === document.body) place.current?.querySelector<HTMLElement>('button, p')?.focus({ preventScroll: true });
  }, [asked, busy]);
  if (!more && !busy && !asked) return null;
  return (
    <div ref={place} className="mt-4">
      {more || busy ? (
        <Button
          variant="outline"
          busy={busy}
          onClick={() => {
            setAsked(true);
            onMore();
          }}
        >
          {t('common.show_more')}
        </Button>
      ) : (
        <p tabIndex={-1} role="status" className="text-muted-foreground">
          {end ?? t('common.shown_all')}
        </p>
      )}
    </div>
  );
}

/** The same for a list that asks for more rows at a time, up to what the server gives. */
export function More({ more, shown, busy }: { more: boolean; shown: Shown; busy: boolean }) {
  const { t } = useI18n();
  const full = more && shown.n >= MOST_SHOWN;
  return <ShowMore more={more && !full} busy={busy} {...(full ? { end: t('common.shown_first', { n: MOST_SHOWN }) } : {})} onMore={shown.grow} />;
}
