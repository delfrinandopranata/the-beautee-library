import { useEffect } from 'react';

/**
 * Keeps the screen from going dark while someone watches it with busy hands. The browser lets go whenever the page
 * is hidden, so it is asked again on return. Where it is not supported or refused, for example to save the battery,
 * the screen goes dark as always.
 */
export function useAwake(on: boolean) {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return;
    let over = false;
    let held: WakeLockSentinel | null = null;
    const ask = async () => {
      if (document.visibilityState !== 'visible' || (held && !held.released)) return;
      const lock = await navigator.wakeLock.request('screen').catch(() => null);
      // The answer can come after the step has ended, or after a second question.
      if (over || (held && !held.released)) void lock?.release();
      else held = lock;
    };
    void ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      over = true;
      document.removeEventListener('visibilitychange', ask);
      void held?.release();
    };
  }, [on]);
}
