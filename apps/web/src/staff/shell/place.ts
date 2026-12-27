import { useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router';

/** How far down each page was. Kept in memory only. */
const places = new Map<string, number>();
/** A list that is not there again by now has changed, and jumping later would only disturb. */
const PATIENCE = 3000;

/**
 * A new page starts at the top. Going back, with the browser or with the link above an entry, returns to the same place
 * in the list and to the entry that was opened. The rows may still be loading, so the page is followed until it is long enough.
 */
export function usePlace() {
  const { pathname } = useLocation();
  const popped = useNavigationType() === 'POP';
  const last = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only another page moves the place, not a filter in the address
  useLayoutEffect(() => {
    const from = last.current;
    last.current = pathname;
    const wanted = from !== null && from !== pathname && (popped || from.startsWith(`${pathname}/`)) ? (places.get(pathname) ?? 0) : 0;
    let waiting = wanted > 0;
    const keep = () => {
      if (!waiting) places.set(pathname, scrollY);
    };
    addEventListener('scroll', keep, { passive: true });
    void scrollTo(0, 0);
    if (!waiting) return () => removeEventListener('scroll', keep);

    const stop = () => {
      waiting = false;
      grows.disconnect();
      clearTimeout(late);
      for (const e of ['wheel', 'touchstart', 'keydown', 'pointerdown']) removeEventListener(e, stop);
    };
    const reach = () => {
      if (!waiting || document.documentElement.scrollHeight - innerHeight < wanted) return;
      stop();
      void scrollTo(0, wanted);
      const opened = [...document.querySelectorAll<HTMLAnchorElement>('main a[href]')].find((a) => a.pathname === from);
      // After the heading of the page, which takes the focus on every arrival.
      setTimeout(() => opened?.focus({ preventScroll: true }));
    };
    const grows = new ResizeObserver(reach);
    const late = setTimeout(stop, PATIENCE);
    grows.observe(document.body);
    // Whoever starts to move on the page themselves is left alone.
    for (const e of ['wheel', 'touchstart', 'keydown', 'pointerdown']) addEventListener(e, stop, { passive: true });
    return () => {
      stop();
      removeEventListener('scroll', keep);
    };
  }, [pathname]);
}
