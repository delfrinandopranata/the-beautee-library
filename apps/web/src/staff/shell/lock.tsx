import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { PasswordInput } from '@/components/password.tsx';
import { Button, Failed, Field } from '@/components/ui';
import { ApiFailure, get, send } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { stretch } from '@/lib/password';
import { useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { AccessFrame } from '../access/frame.tsx';

const IDLE = 5 * 60_000;
const CHECK_EVERY = 5_000;
const requests = new EventTarget();

/** Hide the workspace now, for example before handing the device to someone else. */
export function lockNow(): void {
  requests.dispatchEvent(new Event('lock'));
}

/**
 * Hides the workspace when a shared device is left alone. The page is taken down and everything loaded
 * is forgotten. The server also refuses this session until it is unlocked, so a reload shows nothing.
 */
export function IdleLock({ children, ended }: { children: ReactNode; ended: boolean }) {
  const { session, refresh } = useSession();
  const queries = useQueryClient();
  const [here, setHere] = useState(false);
  const channel = useRef<BroadcastChannel | null>(null);
  const locked = here || (session?.user?.kind === 'staff' && session.user.locked);

  const lock = useCallback(() => {
    setHere(true);
    channel.current?.postMessage('lock');
  }, []);

  useEffect(() => {
    if (locked) return;
    let last = Date.now();
    let told = 0;
    const check = () => {
      if (Date.now() - last >= IDLE) lock();
    };
    const active = () => {
      // The first touch after a long sleep must not count as activity.
      if (Date.now() - last >= IDLE) return lock();
      last = Date.now();
      // Other tabs of the same person stay open while this one is in use.
      if (last - told > 20_000) {
        told = last;
        channel.current?.postMessage('active');
      }
    };
    const c = new BroadcastChannel('tbl-lock');
    channel.current = c;
    c.onmessage = (e) => {
      if (e.data === 'lock') setHere(true);
      if (e.data === 'active') last = Date.now();
    };
    const back = () => {
      if (document.visibilityState === 'visible') check();
    };
    const signs = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;
    for (const s of signs) addEventListener(s, active, { passive: true, capture: true });
    document.addEventListener('visibilitychange', back);
    requests.addEventListener('lock', lock);
    const timer = setInterval(check, CHECK_EVERY);
    return () => {
      for (const s of signs) removeEventListener(s, active, { capture: true });
      document.removeEventListener('visibilitychange', back);
      requests.removeEventListener('lock', lock);
      clearInterval(timer);
      c.close();
      channel.current = null;
    };
  }, [locked, lock]);

  useEffect(() => {
    if (!locked) return;
    // The page is gone by now, so nothing loads this again.
    void queries.cancelQueries({ predicate: (q) => q.queryKey[0] !== 'session' });
    queries.removeQueries({ predicate: (q) => q.queryKey[0] !== 'session' });
    toast.dismiss();
    // Repeated until the server knows, because only the server keeps a reload from opening the workspace.
    let timer: ReturnType<typeof setTimeout>;
    let over = false;
    const tell = () =>
      void send('POST', '/v1/me/lock').catch((e) => {
        if (!over && !(e instanceof ApiFailure && e.status === 401)) timer = setTimeout(tell, CHECK_EVERY);
      });
    tell();
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [locked, queries]);

  // Nothing is left to unlock once the session has ended, so the page goes and the normal sign-in takes over.
  useEffect(() => {
    if (ended && locked) void refresh();
  }, [ended, locked, refresh]);

  if (locked) return <LockScreen onOpen={() => setHere(false)} />;
  return <>{children}</>;
}

function LockScreen({ onOpen }: { onOpen(): void }) {
  const { t } = useI18n();
  const { session, refresh } = useSession();
  const [password, setPassword] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const out = useAction({ success: null, onDone: refresh });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setWorking(true);
    setError(null);
    try {
      const { salt, iterations } = await get<{ salt: string; iterations: number }>('/v1/me/unlock');
      await send('POST', '/v1/me/unlock', { proof: await stretch(password, salt, iterations) });
      await refresh();
      onOpen();
    } catch (err) {
      setError(err);
      setPassword('');
      // The session itself has ended, so the normal sign-in takes over.
      if (err instanceof ApiFailure && err.status === 401) await refresh();
    } finally {
      setWorking(false);
    }
  };
  return (
    <AccessFrame title={t('care.lock.title')} description={t('care.lock.hint', { name: session?.user?.name ?? '' })}>
      <form onSubmit={submit} className="grid gap-5">
        {error !== null && <Failed error={error} />}
        <Field label={t('staff.password')}>
          <PasswordInput autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" size="lg" busy={working}>
          {t('care.lock.open')}
        </Button>
        <p className="text-muted-foreground">{t('care.lock.other')}</p>
        <Button variant="outline" busy={out.busy} onClick={() => out.run({ path: '/v1/auth/logout' })}>
          {t('care.lock.sign_out')}
        </Button>
      </form>
    </AccessFrame>
  );
}
