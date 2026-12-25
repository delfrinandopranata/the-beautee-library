import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import { loadSession, type SessionBranch, type SessionView } from './api.ts';
import { recall, remember } from './store.ts';

interface SessionState {
  session: SessionView | undefined;
  loading: boolean;
  failed: unknown;
  refresh(): Promise<void>;
  /** Someone signed out here on purpose. Without this, a session that is gone has ended by itself. */
  leaving: boolean;
  /** The outlet the team member is working in. */
  branch: SessionBranch | null;
  setBranch(id: string): void;
  can(permission: string): boolean;
}

const Context = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const queries = useQueryClient();
  const q = useQuery({ queryKey: ['session'], queryFn: loadSession, staleTime: 60_000 });
  const [chosen, choose] = useState(() => recall('branch'));
  const [leaving, leave] = useState(false);
  const refresh = useCallback(async () => {
    leave(true);
    // Another person may have signed in, so nothing from the previous one is kept.
    queries.removeQueries({ predicate: (x) => x.queryKey[0] !== 'session' });
    await queries.refetchQueries({ queryKey: ['session'] });
    leave(!queries.getQueryData<SessionView>(['session'])?.user);
  }, [queries]);
  const value = useMemo<SessionState>(() => {
    const branches = q.data?.branches ?? [];
    const branch = branches.find((b) => b.id === chosen) ?? branches[0] ?? null;
    return {
      session: q.data,
      loading: q.isPending,
      failed: q.error,
      refresh,
      leaving,
      branch,
      setBranch: (id) => {
        remember('branch', id);
        choose(id);
      },
      can: (p) => branch?.permissions.includes(p) ?? false,
    };
  }, [q.data, q.isPending, q.error, chosen, refresh, leaving]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/**
 * The session for the pages of the team. When it ends by itself, after its hours are over or because it was closed
 * elsewhere, the pages keep the last one, so that a half-written form stays while the person signs in again.
 */
export function useKeptSession(): { kept: SessionState; ended: boolean } {
  const live = useSession();
  const [last, keep] = useState(live);
  const here = live.session?.user?.kind === 'staff';
  if (here && last !== live) keep(live);
  const ended = !here && Boolean(live.session) && !live.leaving && last.session?.user?.kind === 'staff';
  return { kept: ended ? last : live, ended };
}
export const KeptSession = Context.Provider;

export function useSession(): SessionState {
  const v = useContext(Context);
  if (!v) throw new Error('SessionProvider is missing');
  return v;
}

/** For staff screens, which only render once an outlet is known. */
export function useBranch(): SessionBranch {
  const { branch } = useSession();
  if (!branch) throw new Error('No outlet selected');
  return branch;
}
