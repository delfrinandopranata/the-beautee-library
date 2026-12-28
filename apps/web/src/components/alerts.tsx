import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Notice } from '@/components/notices';
import { Button } from '@/components/ui';
import { get } from '@/lib/api';
import { type AlertState, alertState, appleTouch, askForAlerts, showAlert } from '@/lib/device';
import { useI18n } from '@/lib/i18n';
import { recall, remember } from '@/lib/store';

const changed = new EventTarget();
let chosen = recall('alerts') === 'on';
/** Whether the server also alerts this device while the app is closed. */
let pushed = false;
const tell = () => changed.dispatchEvent(new Event('change'));
function choose(on: boolean): void {
  chosen = on;
  remember('alerts', on ? 'on' : null);
  if (!on) {
    pushed = false;
    void import('@/lib/push').then((m) => m.disconnectPush());
  }
  tell();
}
const subscribe = (fn: () => void) => {
  changed.addEventListener('change', fn);
  return () => changed.removeEventListener('change', fn);
};
/** Whether this person asked for alerts on this device and the browser still allows them. */
export const useAlerts = () => useSyncExternalStore(subscribe, () => chosen && alertState() === 'granted');
export const usePushed = () => useSyncExternalStore(subscribe, () => pushed);

/** Alert once for each new notice while the app is out of sight. It says that there is news, never what. */
export function useNoticeAlert(items: Notice[] | undefined, path: string): void {
  const { t } = useI18n();
  const on = useAlerts();
  const last = useRef<{ id: string; at: number } | null>(null);
  useEffect(() => {
    if (!on) return;
    let current = true;
    void import('@/lib/push')
      .then((m) => m.connectPush({ title: 'The Beautee Library', body: t('notice.other'), path }))
      .then((done) => {
        if (!current) return;
        pushed = done;
        tell();
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [on, path, t]);
  useEffect(() => {
    if (!items) return;
    const newest = items[0] ?? { id: '', at: 0, unread: false };
    const before = last.current;
    last.current = newest;
    if (on && before && newest.id !== before.id && newest.at >= before.at && newest.unread && document.hidden) void showAlert('The Beautee Library', t('notice.other'), path);
  }, [items, on, path, t]);
}

/** Looks for news of a signed-in client on every page, only while they want alerts. */
export function ClientAlerts() {
  const on = useAlerts();
  const closed = usePushed();
  const q = useQuery({
    queryKey: ['notices'],
    queryFn: () => get<{ items: Notice[]; unread: number }>('/v1/me/notices?limit=30'),
    enabled: on,
    refetchInterval: 120_000,
    // The server alerts this device by itself, so a page out of sight need not ask.
    refetchIntervalInBackground: !closed,
  });
  useNoticeAlert(on ? q.data?.items : undefined, '/account/notices');
  return null;
}

/** The browser is asked only after this button. When it says no, the notices stay where they are. */
export function AlertChoice({ className }: { className?: string }) {
  const { t } = useI18n();
  const on = useAlerts();
  const closed = usePushed();
  const [state, setState] = useState<AlertState>(alertState);
  const text = useRef<HTMLParagraphElement>(null);
  const turnOn = async () => {
    const answer = await askForAlerts();
    setState(answer);
    if (answer === 'granted') choose(true);
    // The button is gone after a refusal, so the explanation takes the focus.
    else text.current?.focus();
  };
  const possible = state === 'granted' || state === 'default';
  return (
    <section aria-label={t('alerts.title')} className={className}>
      <p ref={text} tabIndex={-1} role="status" className="outline-none max-w-prose text-muted-foreground">
        {t(
          on
            ? closed
              ? 'alerts.active_closed'
              : 'alerts.active'
            : possible
              ? 'alerts.hint'
              : state === 'denied'
                ? 'alerts.denied'
                : appleTouch()
                  ? 'alerts.install'
                  : 'alerts.unavailable',
        )}
      </p>
      {possible && (
        <Button variant="outline" className="mt-3" onClick={() => (on ? choose(false) : void turnOn())}>
          {t(on ? 'alerts.off' : 'alerts.on')}
        </Button>
      )}
    </section>
  );
}
