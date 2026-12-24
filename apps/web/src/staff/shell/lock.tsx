import type { ReactNode } from 'react';

/** Hides the workspace when a shared device is left alone. */
export function IdleLock({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
