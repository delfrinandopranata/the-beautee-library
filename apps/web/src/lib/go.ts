import { useCallback } from 'react';
import { type NavigateOptions, useLocation, useNavigate } from 'react-router';

/** Go on after a change was saved, unless the person has left for another page in the meantime. */
export function useGoOn() {
  const go = useNavigate();
  const { pathname } = useLocation();
  return useCallback(
    (to: string, opts?: NavigateOptions) => {
      if (window.location.pathname === pathname) void go(to, opts);
    },
    [go, pathname],
  );
}
