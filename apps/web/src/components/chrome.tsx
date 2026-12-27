import { Languages, SunMoon } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { toast } from 'sonner';
import { Button, Menu, MenuLabel, MenuRadio, MenuSeparator } from '@/components/ui';
import { reconciling } from '@/lib/api';
import { cn } from '@/lib/cn';
import { homeZone } from '@/lib/currency';
import { useI18n } from '@/lib/i18n';
import { applyUpdate, useOnline, useOutdated, useUpdate } from '@/lib/offline';
import { useSession } from '@/lib/session';
import { type Theme, useTheme } from '@/lib/theme';

/** The wordmark is drawn for light and dark paper, so the theme picks one. A lazy picture that is hidden is not fetched. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <>
      <img loading="lazy" src="/brand/wordmark.svg" alt="The Beautee Library" className={cn('h-10 w-auto min-w-0 object-contain object-left dark:hidden', className)} />
      <img loading="lazy" src="/brand/wordmark-light.svg" alt="The Beautee Library" className={cn('hidden h-10 w-auto min-w-0 object-contain object-left dark:block', className)} />
    </>
  );
}

export function Preferences() {
  const { t, locale, setLocale } = useI18n();
  const [theme, setTheme] = useTheme();
  return (
    <Menu
      trigger={
        <Button variant="ghost" size="icon" aria-label={`${t('common.language')}, ${t('common.theme')}`}>
          <Languages aria-hidden />
        </Button>
      }
    >
      <MenuLabel>{t('common.language')}</MenuLabel>
      <MenuRadio
        value={locale}
        onValue={(v) => setLocale(v === 'en' ? 'en' : 'id')}
        options={[
          { value: 'id', label: <span lang="id">Bahasa Indonesia</span> },
          { value: 'en', label: <span lang="en">English</span> },
        ]}
      />
      <MenuSeparator />
      <MenuLabel className="flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground">
        <SunMoon className="size-4" aria-hidden /> {t('common.theme')}
      </MenuLabel>
      <MenuRadio value={theme} onValue={(v) => setTheme(v as Theme)} options={(['system', 'light', 'dark'] as const).map((v) => ({ value: v, label: t(`common.theme.${v}`) }))} />
    </Menu>
  );
}

/** Connection loss, reconciling and updates, announced politely. */
export function StatusStrip() {
  const { t, date, time } = useI18n();
  const zone = useSession().branch?.timeZone ?? homeZone();
  const online = useOnline();
  const { since, retry } = useOutdated();
  const [asking, setAsking] = useState(false);
  const again = async () => {
    setAsking(true);
    await retry();
    setAsking(false);
  };
  const update = useUpdate();
  const [checking, setChecking] = useState(false);
  const was = useRef(online);
  useEffect(() => {
    if (online && !was.current) toast.success(t('common.online'));
    was.current = online;
  }, [online, t]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const show = () => {
      setChecking(true);
      clearTimeout(timer);
      timer = setTimeout(() => setChecking(false), 10_000);
    };
    reconciling.addEventListener('retry', show);
    return () => {
      reconciling.removeEventListener('retry', show);
      clearTimeout(timer);
    };
  }, []);
  return (
    <div role="status" className="no-print">
      {!online && <p className="bg-attention-soft px-4 py-2 text-center font-bold text-attention">{t('common.offline')}</p>}
      {online && checking && <p className="bg-secondary px-4 py-2 text-center text-secondary-foreground">{t('common.checking')}</p>}
      {online && since !== null && (
        <p className="flex flex-wrap items-center justify-center gap-x-3 bg-attention-soft px-4 py-1 text-center font-bold text-attention">
          {t('common.outdated', { date: date(since, zone), time: time(since, zone) })}{' '}
          <Button variant="link" className="text-attention" busy={asking} onClick={again}>
            {t('common.retry')}
          </Button>
        </p>
      )}
      {update && (
        <p className="flex flex-wrap items-center justify-center gap-3 bg-secondary px-4 py-1 text-secondary-foreground">
          {t('site.update')}{' '}
          <Button variant="link" onClick={applyUpdate}>
            {t('site.update_now')}
          </Button>
        </p>
      )}
    </div>
  );
}

export function SkipLink() {
  const { t } = useI18n();
  return (
    <a
      href="#main"
      className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-4 focus:py-3 focus:text-primary-foreground"
    >
      {t('common.skip')}
    </a>
  );
}

/** Heading, document title and focus after navigation, so each page announces itself. */
export function PageHeader({ title, description, actions, back }: { title: string; description?: ReactNode; actions?: ReactNode; back?: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  const { key, pathname } = useLocation();
  useEffect(() => {
    document.title = `${title} | The Beautee Library`;
  }, [title]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: focus moves once for each page, not when filters in the address change
  useEffect(() => {
    if (key !== 'default') ref.current?.focus({ preventScroll: true });
  }, [pathname]);
  return (
    <header className="mb-6 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      {/* From a tablet on a long description breaks into lines before it pushes the buttons below it. */}
      <div className="min-w-0 max-w-2xl sm:flex-1 sm:basis-72">
        {back}
        <h1 ref={ref} tabIndex={-1} className="outline-none">
          {title}
        </h1>
        {description && <p className="mt-2 text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}
