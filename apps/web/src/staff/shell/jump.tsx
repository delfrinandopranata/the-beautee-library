import { CalendarPlus, CalendarSearch, LockKeyhole, type LucideIcon, Search, ShieldCheck, UserRound, UsersRound } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Failed, Field, Input, Sheet } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { matches } from '@/lib/match';
import { useBranch, useSession } from '@/lib/session';
import { type FoundClient, useFind, useWelcome } from '../floor/lookup.tsx';
import type { StaffRoute } from '../routes.tsx';
import { lockNow } from './lock.tsx';

type NavRoute = StaffRoute & { nav: NonNullable<StaffRoute['nav']> };
type Go = (path: string, state?: unknown) => void;

/** Close the panel first and then open the page, so that focus ends on the new page and not on the button behind it. */
export function useGo(open: boolean, close: () => void): Go {
  const navigate = useNavigate();
  const next = useRef<{ path: string; state: unknown } | null>(null);
  useEffect(() => {
    const to = next.current;
    if (open || !to) return;
    next.current = null;
    // The closing panel gives focus back in a task of its own, which is already waiting by now.
    setTimeout(() => navigate(to.path, { state: to.state }));
  }, [open, navigate]);
  return (path, state) => {
    next.current = { path, state };
    close();
  };
}

const APPLE = /Mac|iPhone|iPad/.test(navigator.platform);

/** Open any page, task, visit or client by typing. */
export function Jump({ nav }: { nav: NavRoute[] }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const go = useGo(open, close);
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'k' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      // Never over another panel: it may hold unsaved work, or be the page that a client is reading.
      if (document.querySelector('[role=dialog], [role=alertdialog], [role=menu]')) return;
      e.preventDefault();
      setOpen(true);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, []);
  return (
    <>
      <Button variant="outline" className="mr-2 hidden font-normal text-muted-foreground lg:inline-flex" aria-keyshortcuts="Control+K Meta+K" onClick={() => setOpen(true)}>
        <Search aria-hidden /> {t('staff.jump')}
        <kbd aria-hidden className="ml-4 font-sans text-sm pointer-coarse:hidden">
          {APPLE ? '⌘K' : 'Ctrl K'}
        </kbd>
      </Button>
      <Sheet open={open} onOpenChange={setOpen} title={t('staff.jump')} side="center">
        <JumpPanel nav={nav} go={go} close={close} focus />
      </Sheet>
    </>
  );
}

interface Item {
  key: string;
  icon: LucideIcon;
  label: string;
  detail?: string;
  run(): void;
}

/** The field and its list. `idle` takes the place of the list until something is typed. */
export function JumpPanel({ nav, go, close, focus, idle }: { nav: NavRoute[]; go: Go; close(): void; focus?: boolean; idle?: ReactNode }) {
  const { t, date, time } = useI18n();
  const { can } = useSession();
  const { timeZone } = useBranch();
  const list = useId();
  const input = useRef<HTMLInputElement>(null);
  const [at, setAt] = useState(0);
  const f = useFind();
  const welcome = useWelcome((c: FoundClient) => go('/team/calendar/new', { client: { id: c.id, name: c.name } }));
  const typed = f.q.trim();
  const people = can('clients.read') && can('visits.read');
  const asked = typed.length > 1 && f.asked === typed;
  const found = asked ? f.found.data : undefined;

  useEffect(() => {
    // After the panel has remembered what opened it.
    if (!focus) return;
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [focus]);

  const results: Item[] = [
    ...(found?.visits ?? []).map((v) => ({
      key: v.id,
      icon: CalendarSearch,
      label: v.client ?? t('desk.no_name'),
      detail: `${v.code}, ${date(v.starts, timeZone)}, ${time(v.starts, timeZone)}`,
      run: () => go(`/team/calendar?visit=${v.id}`),
    })),
    ...(found?.clients ?? [])
      .filter((c) => c.here || can('visits.write'))
      .map((c) => ({
        key: c.id,
        icon: UserRound,
        label: c.name,
        detail: [c.phone || t('desk.no_phone'), ...(c.here ? [] : [t('staff.jump_welcome')])].join(', '),
        // The record of a client of another outlet opens only by booking for them, which is recorded.
        run: () => (c.here ? go(`/team/clients/${c.id}`) : welcome.choose(c, f.asked)),
      })),
  ];
  const tasks: Item[] = [
    ...(can('visits.write')
      ? [
          { key: 'new', icon: CalendarPlus, label: t('desk.new_visit'), run: () => go('/team/calendar/new') },
          { key: 'group', icon: UsersRound, label: t('desk.group_new'), run: () => go('/team/calendar/group') },
        ]
      : []),
    { key: 'security', icon: ShieldCheck, label: t('staff.security'), run: () => go('/team/security') },
    {
      key: 'lock',
      icon: LockKeyhole,
      label: t('care.lock.now'),
      run: () => {
        close();
        lockNow();
      },
    },
  ].filter((x) => matches(typed, x.label));
  const pages: Item[] = nav
    .filter((r) => matches(typed, t(r.nav.label), t(`staff.group.${r.nav.group}`)))
    // A page whose own name fits comes before the rest of its group.
    .sort((a, b) => Number(matches(typed, t(b.nav.label))) - Number(matches(typed, t(a.nav.label))))
    .map((r) => ({ key: r.path, icon: r.nav.icon, label: t(r.nav.label), detail: t(`staff.group.${r.nav.group}`), run: () => go(`/team/${r.path}`) }));
  // A search that failed stays in the list, to try again.
  const search: Item[] =
    people && typed.length > 1 && (!asked || f.found.isError)
      ? [{ key: 'search', icon: Search, label: t('staff.jump_people', { text: typed }), run: () => (asked ? void f.found.refetch() : f.search()) }]
      : [];

  const groups = [
    { name: t('staff.jump_results'), items: results },
    { name: t('staff.jump_pages'), items: pages },
    { name: t('staff.jump_tasks'), items: tasks },
    { name: t('desk.find'), items: search },
  ].filter((g) => g.items.length);
  const all = groups.flatMap((g) => g.items);
  const active = Math.min(at, all.length - 1);
  const id = (item: Item) => `${list}-${item.key}`;
  const showList = !idle || typed !== '';

  const move = (to: number) => {
    const n = (to + all.length) % all.length;
    setAt(n);
    const item = all[n];
    if (item) document.getElementById(id(item))?.scrollIntoView({ block: 'nearest' });
  };
  const key = (e: KeyboardEvent) => {
    // Enter that only accepts a word from an input method is not a choice.
    if (!showList || !all.length || e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown') move(active + 1);
    else if (e.key === 'ArrowUp') move(active - 1);
    else if (e.key === 'Enter') choose(all[active]);
    else return;
    e.preventDefault();
  };
  const choose = (item: Item | undefined) => {
    if (!item || welcome.busy) return;
    setAt(0);
    item.run();
  };

  return (
    // At a fixed height the field stays where it is while the list grows and shrinks.
    <div className={cn('grid content-start gap-4', focus && 'md:min-h-[60dvh]')}>
      <Field label={t(people ? 'staff.jump_label' : 'staff.jump_label_pages')} {...(people ? { hint: t('desk.find_hint') } : {})}>
        <Input
          ref={input}
          type="search"
          autoComplete="off"
          enterKeyHint="go"
          maxLength={80}
          role="combobox"
          aria-expanded={showList && all.length > 0}
          aria-controls={list}
          aria-autocomplete="list"
          aria-activedescendant={showList && all[active] ? id(all[active]) : undefined}
          value={f.q}
          onChange={(e) => {
            f.setQ(e.target.value);
            setAt(0);
          }}
          onKeyDown={key}
        />
      </Field>
      {asked && f.found.error && <Failed error={f.found.error} />}
      <p role="status" className={cn('text-muted-foreground', !(asked && (f.found.isFetching || (found && !results.length))) && all.length > 0 && 'sr-only')}>
        {!showList
          ? ''
          : asked && f.found.isFetching
            ? t('common.loading')
            : found && !results.length
              ? t('desk.find_none')
              : typed && (all.length ? t('staff.jump_count', { count: all.length }) : t('staff.jump_none'))}
      </p>
      {showList ? (
        <div id={list} role="listbox" aria-label={t('staff.jump')} className="grid gap-4">
          {groups.map((g, n) => (
            // biome-ignore lint/a11y/useSemanticElements: a fieldset is not allowed in a listbox
            <div key={g.name} role="group" aria-labelledby={`${list}-g${n}`}>
              <p id={`${list}-g${n}`} className="mb-1 px-3 font-serif text-lg font-bold text-muted-foreground">
                {g.name}
              </p>
              {g.items.map((item) => {
                const on = item === all[active];
                return (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: the field above handles the keys for the whole list
                  <div
                    key={item.key}
                    id={id(item)}
                    role="option"
                    tabIndex={-1}
                    aria-selected={on}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(item)}
                    className={cn(
                      'flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 py-1.5 hover:bg-secondary',
                      on && 'bg-secondary outline-2 -outline-offset-2 outline-primary',
                    )}
                  >
                    <item.icon className="size-5 shrink-0" aria-hidden />
                    <span className="min-w-0 flex-1 break-words font-bold">{item.label}</span>
                    {item.detail && <span className="tabular min-w-0 text-right text-sm text-muted-foreground">{item.detail}</span>}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      ) : (
        idle
      )}
    </div>
  );
}
