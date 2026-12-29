import { useQueryClient } from '@tanstack/react-query';
import { LockKeyhole, LogOut, Menu as MenuIcon, ShieldCheck, UserRound } from 'lucide-react';
import { type CSSProperties, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router';
import { Preferences, SkipLink, StatusStrip, Wordmark } from '@/components/chrome';
import { Missing } from '@/components/page';
import { Badge, Button, Empty, Failed, LeaveGuard, Loading, Menu, MenuItem, MenuLabel, Select, Sheet } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { KeptSession, useKeptSession, useSession } from '@/lib/session';
import { remember } from '@/lib/store';
import { useAction } from '@/lib/use-action';
import { Unread } from '../people/board-parts.tsx';
import { DueTasks } from '../people/task-parts.tsx';
import { GROUPS, type StaffRoute, staffRoutes } from '../routes.tsx';
import { Bell } from './bell.tsx';
import { Ended } from './ended.tsx';
import { Jump, JumpPanel, useGo } from './jump.tsx';
import { IdleLock, lockNow } from './lock.tsx';
import { usePlace } from './place.ts';

type NavRoute = StaffRoute & { nav: NonNullable<StaffRoute['nav']> };

export default function StaffApp() {
  const { kept, ended } = useKeptSession();
  const { session, loading, failed, branch, can, refresh } = kept;
  const queries = useQueryClient();
  const user = session?.user;
  const who = user?.kind === 'staff' ? JSON.stringify([user.staffId, user.name, user.owner]) : '';
  const before = useRef(who);
  // Another person signed in here or in another tab: nothing loaded for the one before may show, not even for a moment.
  useLayoutEffect(() => {
    if (before.current && who && before.current !== who) void queries.resetQueries({ predicate: (q) => q.queryKey[0] !== 'session' });
    before.current = who;
  }, [who, queries]);
  const { t } = useI18n();
  const { pathname } = useLocation();
  if (loading)
    return (
      <div className="p-6">
        <Loading />
      </div>
    );
  if (!session)
    return (
      <div className="mx-auto max-w-xl p-6">
        <Failed error={failed} onRetry={refresh} />
      </div>
    );
  if (session.setupNeeded) return <Navigate to="/setup" replace />;
  if (session.user?.kind !== 'staff' || (ended && !branch)) return <Navigate to={`/team/login?next=${encodeURIComponent(pathname)}`} replace />;
  if (!branch)
    return (
      <Frame nav={[]}>
        <Empty title={t('staff.no_access')}>{t('staff.no_access_hint')}</Empty>
      </Frame>
    );
  const open = staffRoutes.filter((r) => r.permissions.some(can));
  const outlets = (r: StaffRoute) => session.branches.filter((b) => r.permissions.some((p) => b.permissions.includes(p))).length;
  const nav = open
    .filter((r): r is NavRoute => Boolean(r.nav) && (!r.several || outlets(r) > 1))
    .sort((a, b) => GROUPS.indexOf(a.nav.group) - GROUPS.indexOf(b.nav.group) || a.nav.order - b.nav.order);
  const start = barOf(nav, session.user.owner)[0];
  return (
    <KeptSession value={kept}>
      <IdleLock key={who} ended={ended}>
        <Frame nav={nav}>
          <Suspense fallback={<Loading />}>
            {/* A new outlet starts every page afresh. */}
            <Routes key={branch.id}>
              <Route index element={start ? <Navigate to={start.path} replace /> : <Empty title={t('staff.no_access')}>{t('staff.no_access_hint')}</Empty>} />
              {open.map((r) => (
                <Route key={r.path} path={r.path} element={<r.component />} />
              ))}
              <Route
                path="*"
                element={
                  <Missing
                    title={t('staff.not_here')}
                    action={
                      start && (
                        <Button asChild>
                          <Link to={`/team/${start.path}`}>{t(start.nav.label)}</Link>
                        </Button>
                      )
                    }
                  >
                    {t('staff.not_here_hint')}
                  </Missing>
                }
              />
            </Routes>
          </Suspense>
        </Frame>
      </IdleLock>
      {ended && <Ended />}
    </KeptSession>
  );
}

/** A phone held sideways is low, so the bar puts each name beside its icon. */
const SIDEWAYS = 'sm:short:min-h-11 sm:short:flex-row sm:short:justify-center sm:short:gap-1.5';

function Groups({ nav, onPick }: { nav: NavRoute[]; onPick?: () => void }) {
  const { t } = useI18n();
  return (
    <nav aria-label={t('common.menu')} className="grid gap-5">
      {GROUPS.filter((g) => nav.some((r) => r.nav.group === g)).map((g) => (
        <div key={g}>
          <p className="mb-1 px-3 font-serif text-lg font-bold text-muted-foreground">{t(`staff.group.${g}`)}</p>
          <ul>
            {nav
              .filter((r) => r.nav.group === g)
              .map(({ path, nav: { icon: Icon, label } }) => (
                <li key={path}>
                  <NavLink
                    to={`/team/${path}`}
                    {...(onPick ? { onClick: onPick } : {})}
                    className={({ isActive }) =>
                      cn(
                        'flex min-h-11 items-center gap-3 rounded-lg px-3 text-muted-foreground hover:bg-secondary hover:text-foreground',
                        isActive && 'bg-secondary font-bold text-foreground',
                      )
                    }
                  >
                    <Icon className="size-5 shrink-0" aria-hidden /> {t(label)}
                  </NavLink>
                </li>
              ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function OutletPicker() {
  const { session, branch, setBranch } = useSession();
  const { t } = useI18n();
  const all = session?.branches ?? [];
  if (all.length < 2) return <p className="truncate font-bold">{branch?.name}</p>;
  return (
    <Select aria-label={t('common.outlet')} value={branch?.id ?? ''} onChange={(e) => setBranch(e.target.value)} className="min-w-28 max-w-56 font-bold">
      {all.map((b) => (
        <option key={b.id} value={b.id}>
          {b.name}
        </option>
      ))}
    </Select>
  );
}

const CLIENT_WORK = ['my-day', 'time', 'resets', 'stock'];
const STOCK_WORK = ['stock', 'purchases', 'transfers', 'counts'];
const OWNER_WORK = ['overview', 'calendar', 'arrivals', 'till'];
const MONEY_WORK = ['overview', 'expenses', 'settlements', 'ledger'];

/**
 * The four pages in the bar at the bottom; the first one is also where the person starts. Whoever works with clients needs their own
 * day, their hours and clean places all day long, and whoever only keeps the stock needs the shelf. The books come before the till for
 * whoever keeps them, and the owner starts with what needs a decision and how the day went. Anyone else has the first pages of the menu.
 */
function barOf(nav: NavRoute[], owner = false): NavRoute[] {
  const has = (path: string) => nav.some((r) => r.path === path);
  const first = owner ? OWNER_WORK : has('calendar') ? [] : has('my-day') ? CLIENT_WORK : has('purchases') ? STOCK_WORK : has('ledger') ? MONEY_WORK : [];
  const own = first.flatMap((path) => nav.find((r) => r.path === path) ?? []);
  return [...own, ...nav.filter((r) => !own.includes(r))].slice(0, 4);
}

function Frame({ nav, children }: { nav: NavRoute[]; children: React.ReactNode }) {
  const { t } = useI18n();
  const { session, refresh } = useSession();
  const [more, setMore] = useState(false);
  const closeMenu = useCallback(() => setMore(false), []);
  const go = useGo(more, closeMenu);
  const { pathname } = useLocation();
  const logout = useAction({ success: null, onDone: refresh });
  usePlace();
  // The menu is longer than most screens, so the open page is brought into view in it.
  const side = useRef<HTMLElement>(null);
  // theme.js reads this when the installed app starts.
  useEffect(() => remember('opens', 'team'), []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the menu moves when another page opens
  useEffect(() => {
    const list = side.current;
    const on = list?.querySelector<HTMLElement>('[aria-current=page]');
    if (!list || !on) return;
    const top = on.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (top < 0 || top + on.clientHeight > list.clientHeight) list.scrollTop += top - list.clientHeight / 2;
  }, [pathname]);
  const bar = barOf(nav, session?.user?.kind === 'staff' && session.user.owner);
  // A page without its own place in the bar is found under Menu, so Menu is the one that stands out.
  const inMenu = !bar.some((r) => `${pathname}/`.startsWith(`/team/${r.path}/`));
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[16rem_1fr]">
      <SkipLink />
      <aside ref={side} className="no-print sticky top-0 hidden h-dvh overflow-y-auto border-r border-border bg-card px-3 py-5 lg:block">
        <Link to="/team" className="mb-6 flex min-h-11 items-center px-3">
          <Wordmark />
        </Link>
        <Groups nav={nav} />
      </aside>
      <div className="flex min-w-0 flex-col">
        <StatusStrip />
        <header className="no-print sticky top-0 z-20 border-b border-border bg-background pt-safe short:static">
          <div className="flex min-h-16 flex-wrap items-center justify-between gap-x-3 px-4 py-2.5 lg:px-8">
            {/* Gives way until a short name just fits. Only then do the buttons take a line of their own. */}
            <div className="flex min-w-0 flex-1 basis-28 items-center gap-3">
              <OutletPicker />
              {session && session.environment !== 'production' && (
                <Badge tone="attention" className="max-[23rem]:hidden">
                  {session.environment}
                </Badge>
              )}
            </div>
            <div className="flex items-center">
              {nav.length > 0 && <Jump nav={nav} />}
              <Bell />
              <Preferences />
              <Menu
                trigger={
                  <Button variant="ghost" className="max-w-40 max-sm:px-3">
                    <UserRound className="sm:hidden" aria-hidden />
                    <span className="truncate max-sm:sr-only">{session?.user?.name}</span>
                  </Button>
                }
              >
                <MenuLabel>{session?.user?.name}</MenuLabel>
                <MenuItem asChild>
                  <Link to="/team/security">
                    <ShieldCheck aria-hidden /> {t('staff.security')}
                  </Link>
                </MenuItem>
                <MenuItem onSelect={lockNow}>
                  <LockKeyhole aria-hidden /> {t('care.lock.now')}
                </MenuItem>
                <MenuItem onSelect={() => logout.run({ path: '/v1/auth/logout' })}>
                  <LogOut aria-hidden /> {t('staff.sign_out')}
                </MenuItem>
              </Menu>
            </div>
          </div>
        </header>
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-7xl flex-1 px-4 pb-28 pt-6 outline-none lg:px-8 lg:pb-12">
          {bar[0] && pathname === `/team/${bar[0].path}` && <Unread />}
          {bar[0] && pathname === `/team/${bar[0].path}` && <DueTasks />}
          {children}
        </main>
        {nav.length > 0 && (
          <nav
            aria-label={t('staff.quick')}
            className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card pb-[env(safe-area-inset-bottom)] lg:hidden [body:has([data-dock])_&]:hidden"
          >
            {/* When the names are too long for the phone the pages scroll, and Menu, which leads to all of them, stays in view. */}
            <div className="flex">
              <ul
                // A browser leaves a page that is half in view where it is, also when the keyboard reaches it.
                onFocus={(e) => e.target.scrollIntoView({ block: 'nearest', inline: 'nearest' })}
                className="flex min-w-0 flex-auto overflow-x-auto [scrollbar-width:none] [&_:focus-visible]:-outline-offset-3"
              >
                {bar.map(({ path, nav: { icon: Icon, label } }) => (
                  <li key={path} className="flex-auto sm:flex-1 sm:basis-0">
                    <NavLink
                      to={`/team/${path}`}
                      className={({ isActive }) =>
                        cn(
                          'flex min-h-14 min-w-[44px] flex-col items-center gap-0.5 px-0.5 py-1.5 text-center text-[min(0.8125rem,15px)] leading-tight text-muted-foreground',
                          SIDEWAYS,
                          isActive && 'font-bold text-foreground',
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <span className={cn('rounded-full px-[12px] py-0.5 sm:short:px-2', isActive && 'bg-secondary')}>
                            <Icon className="size-5" aria-hidden />
                          </span>
                          {/* The bold copy keeps its room, so nothing shifts when a page opens. */}
                          <span className="grid grid-cols-[auto]">
                            <span className="col-start-1 row-start-1">{t(label)}</span>
                            <span aria-hidden className="invisible col-start-1 row-start-1 font-bold">
                              {t(label)}
                            </span>
                          </span>
                        </>
                      )}
                    </NavLink>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                onClick={() => setMore(true)}
                // A tablet has room for equal places. On a phone each takes the width of its name.
                style={{ '--places': bar.length + 1 } as CSSProperties}
                className={cn(
                  'flex min-h-14 min-w-[52px] shrink-0 sm:w-[calc(100%/var(--places))] flex-col items-center gap-0.5 px-0.5 py-1.5 text-center text-[min(0.8125rem,15px)] leading-tight text-muted-foreground',
                  SIDEWAYS,
                  inMenu && 'text-foreground min-[15rem]:font-bold',
                )}
              >
                <span className={cn('rounded-full px-[12px] py-0.5 sm:short:px-2', inMenu && 'bg-secondary')}>
                  <MenuIcon className="size-5" aria-hidden />
                </span>
                {t('common.menu')}
              </button>
            </div>
          </nav>
        )}
      </div>
      <LeaveGuard />
      <Sheet open={more} onOpenChange={setMore} title={t('common.menu')}>
        {nav.length > 0 && <JumpPanel nav={nav} go={go} close={closeMenu} idle={<Groups nav={nav} onPick={closeMenu} />} />}
      </Sheet>
    </div>
  );
}
