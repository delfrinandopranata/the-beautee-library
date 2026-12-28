import { Check, CircleAlert } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n';

/** One part of a form: the id of the element around it, what it is called and whether it still has a mistake. */
export interface Part {
  place: string;
  label: string;
  wrong: boolean;
}

/** The message at a group of choices, which names it with aria-describedby so that it is read on entering the group. */
export function Missing({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="flex items-start gap-1.5 text-sm font-bold text-destructive">
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {children}
    </p>
  );
}

function goTo(place: string) {
  const field = document.getElementById(place)?.querySelector<HTMLElement>('input, textarea, select, button:not([disabled]), a[href]');
  // The field, not the part around it: a list of services can be taller than the screen.
  field?.scrollIntoView({ block: 'center' });
  field?.focus({ preventScroll: true });
}

/**
 * For a form longer than a screen. One mistake moves the focus to its field. Several are listed above the form,
 * each leading to its field. A part put right stays in the list with a tick, so nothing moves while someone types.
 */
export function useMistakes(parts: readonly Part[]): { list: ReactNode; stop(): boolean; clear(): void } {
  const { t } = useI18n();
  const title = useId();
  const box = useRef<HTMLDivElement>(null);
  const [found, setFound] = useState<readonly string[]>([]);
  const several = found.length > 1;
  // Each try stores a new array, so a second try with the same mistakes moves the focus again.
  useEffect(() => {
    if (several) {
      box.current?.scrollIntoView({ block: 'center' });
      box.current?.focus({ preventScroll: true });
    } else if (found[0]) goTo(found[0]);
  }, [found, several]);
  return {
    stop() {
      const wrong = parts.filter((p) => p.wrong).map((p) => p.place);
      setFound(wrong);
      return wrong.length > 0;
    },
    clear: () => setFound([]),
    list: several && (
      // biome-ignore lint/a11y/useSemanticElements: a fieldset groups fields, this groups the ways to them
      <div ref={box} role="group" aria-labelledby={title} tabIndex={-1} className="rounded-lg border-2 border-destructive px-4 py-3">
        <p id={title} className="flex items-start gap-2 font-bold">
          <CircleAlert className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden /> {t('common.mistakes')}
        </p>
        <ul className="mt-1">
          {found.flatMap((place) => {
            const part = parts.find((p) => p.place === place);
            if (!part) return [];
            return [
              <li key={place}>
                <button type="button" className="flex min-h-11 w-full items-center gap-2 py-2 text-left" onClick={() => goTo(place)}>
                  <span className={part.wrong ? 'underline underline-offset-4' : 'text-muted-foreground'}>{part.label}</span>
                  {!part.wrong && (
                    <>
                      <Check className="size-4 shrink-0" strokeWidth={3} aria-hidden />
                      <span className="sr-only">{t('common.mistake_fixed')}</span>
                    </>
                  )}
                </button>
              </li>,
            ];
          })}
        </ul>
      </div>
    ),
  };
}
