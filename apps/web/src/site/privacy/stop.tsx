import { useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Button, Failed, Loading, Note } from '@/components/ui';
import { ask, unanswered } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';

/** Reads the private part of an opt-out link once and takes it out of the address and history. */
export function useStopToken(): string {
  const { hash, pathname } = useLocation();
  const navigate = useNavigate();
  const given = /^#stop=([\w.~-]{20,400})$/.exec(hash)?.[1] ?? '';
  const [token, setToken] = useState(given);
  useLayoutEffect(() => {
    if (!given) return;
    setToken(given);
    navigate(pathname, { replace: true });
  }, [given, navigate, pathname]);
  return given || token;
}

/** Works for anyone holding the link. No account is needed, and nothing changes until the button is pressed. */
export function StopMessages({ token }: { token: string }) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);
  const q = useQuery({ queryKey: ['opt-out', token], queryFn: () => ask<{ on: boolean }>('/v1/opt-out/check', { token }), retry: false });
  const stop = useAction({ success: null, quiet: true, onDone: () => setDone(true) });
  if (q.isPending) return <Loading rows={1} />;
  if (unanswered(q.error)) return <Failed className="mb-8" error={q.error} onRetry={() => q.refetch()} />;
  if (q.error)
    return (
      <Note tone="attention" live className="mb-8" title={t('privacy.stop_broken')}>
        {t('privacy.stop_broken_hint')}
      </Note>
    );
  if (done || !q.data?.on)
    return (
      <Note tone="success" live className="mb-8" title={t('privacy.stopped')}>
        {t('privacy.stopped_hint')}
      </Note>
    );
  return (
    <section className="mb-10 grid gap-3 rounded-xl border border-border bg-card p-5">
      <h2>{t('privacy.stop_title')}</h2>
      <p>{t('privacy.stop_hint')}</p>
      {stop.error !== null && <Failed error={stop.error} />}
      <Button className="justify-self-start" busy={stop.busy} onClick={() => stop.run({ path: '/v1/opt-out', body: { token } })}>
        {t('privacy.stop_do')}
      </Button>
    </section>
  );
}
