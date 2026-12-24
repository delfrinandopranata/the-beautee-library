import { useLayoutEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { useI18n } from '@/lib/i18n';
import { useOnline } from '@/lib/offline';

/**
 * Pages about one client. Without a connection nobody can tell whether a visit still stands or whose
 * phone this is by now, so nothing of it is shown. An open page is only hidden, so typed answers stay.
 */
export function Private() {
  const { t } = useI18n();
  const online = useOnline();
  const { pathname } = useLocation();
  // Only the page that was open when the connection went is kept. Going elsewhere lets go of it.
  const [opened, setOpened] = useState(online ? pathname : null);
  const keep = online || opened === pathname ? pathname : null;
  if (opened !== keep) setOpened(keep);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (online) return;
    const { title, activeElement: active } = document;
    const field = active instanceof HTMLElement && box.current?.contains(active) ? active : null;
    return () => {
      if (!navigator.onLine) return;
      document.title = title;
      // The heading below had the focus and is gone. A person who moved on meanwhile is left alone.
      requestAnimationFrame(() => document.activeElement === document.body && field?.focus());
    };
  }, [online]);
  return (
    <>
      {!online && (
        <div className="mx-auto w-full max-w-3xl px-5 py-8 pb-16">
          <PageHeader title={t('site.private_offline')} description={t('site.private_offline_hint')} />
        </div>
      )}
      <div ref={box} hidden={!online}>
        {keep && <Outlet />}
      </div>
    </>
  );
}
