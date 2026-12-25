import type { ReactNode } from 'react';

/** Move to a part of the page that is still to be filled in. The part needs an id and can take the focus. */
export function goTo(id: string) {
  const el = document.getElementById(id);
  el?.scrollIntoView({ block: 'start' });
  el?.focus({ preventScroll: true });
}

/** On a phone the main button of a long form stays in reach here, and until the form is complete it leads to what is still missing. */
export function ActionBar({ price, text, children }: { price?: string | null; text: ReactNode; children: ReactNode }) {
  return (
    <div data-dock className="@container fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card px-4 pb-safe pt-3 lg:hidden">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-24">
          {price && <p className="tabular font-bold">{price}</p>}
          <p className="text-sm text-muted-foreground @max-[14rem]:hidden">{text}</p>
        </div>
        {children}
      </div>
    </div>
  );
}
