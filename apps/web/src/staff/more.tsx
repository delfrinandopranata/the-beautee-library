import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { MOST_SHOWN, type Shown } from './shown.ts';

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
        <p tabIndex={-1} role="status" className="w-fit text-muted-foreground">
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
