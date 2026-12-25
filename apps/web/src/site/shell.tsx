import { BookOpen, CalendarHeart, UserRound } from 'lucide-react';
import { Link, NavLink, Outlet, ScrollRestoration } from 'react-router';
import { ClientAlerts } from '@/components/alerts';
import { Preferences, SkipLink, StatusStrip, Wordmark } from '@/components/chrome';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { Install } from './install.tsx';

const NAV = [
  { to: '/', label: 'site.nav.services', icon: BookOpen },
  { to: '/visits', label: 'site.nav.visits', icon: CalendarHeart },
  { to: '/account', label: 'site.nav.account', icon: UserRound },
] as const;

export function SiteShell() {
  const { t } = useI18n();
  const { session } = useSession();
  return (
    <div className="flex min-h-dvh flex-col">
      <SkipLink />
      {session?.user?.kind === 'client' && <ClientAlerts key={session.user.clientId} />}
      <StatusStrip />
      <header className="no-print border-b border-border pt-safe">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3">
          <Link to="/" aria-label="The Beautee Library" className="flex min-h-11 items-center">
            <Wordmark />
          </Link>
          <div className="flex items-center gap-1">
            <nav aria-label={t('common.menu')} className="hidden md:flex">
              {NAV.map((n) => (
                <NavLink
                  key={n.to}
                  to={n.to}
                  end={n.to === '/'}
                  className={({ isActive }) =>
                    cn(
                      'inline-flex min-h-11 items-center px-4 font-bold text-muted-foreground hover:text-foreground',
                      isActive && 'text-foreground underline decoration-2 underline-offset-8',
                    )
                  }
                >
                  {t(n.label)}
                </NavLink>
              ))}
            </nav>
            <Preferences />
          </div>
        </div>
      </header>
      {/* On a phone the footer starts below the screen, so it never jumps while a page fills in. */}
      <main id="main" tabIndex={-1} className="flex-1 outline-none max-md:min-h-dvh">
        <Outlet />
      </main>
      <footer className="no-print border-t border-border pb-24 md:pb-6 max-lg:[body:has([data-dock])_&]:pb-44">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-6 text-muted-foreground">
          <p>{t('site.footer')}</p>
          <div className="flex flex-wrap items-center gap-x-5">
            <Install />
            <Link className="inline-flex min-h-11 items-center underline underline-offset-4" to="/privacy">
              {t('site.privacy')}
            </Link>
            <Link className="inline-flex min-h-11 items-center underline underline-offset-4" to="/team">
              {t('site.team')}
            </Link>
          </div>
        </div>
      </footer>
      {/* Hidden while a page shows its own summary bar, marked with data-dock. */}
      <nav
        aria-label={t('common.menu')}
        className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] md:hidden [body:has([data-dock])_&]:hidden"
      >
        <ul className="grid grid-cols-3">
          {NAV.map(({ icon: Icon, ...n }) => (
            <li key={n.to}>
              <NavLink
                to={n.to}
                end={n.to === '/'}
                className={({ isActive }) =>
                  cn('flex min-h-14 flex-col items-center justify-center gap-0.5 text-[min(0.875rem,17px)] text-muted-foreground', isActive && 'font-bold text-foreground')
                }
              >
                {({ isActive }) => (
                  <>
                    <span className={cn('rounded-full px-4 py-0.5', isActive && 'bg-secondary')}>
                      <Icon className="size-5" aria-hidden />
                    </span>
                    {t(n.label)}
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <ScrollRestoration />
    </div>
  );
}
