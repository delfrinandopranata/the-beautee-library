import { useQuery } from '@tanstack/react-query';
import { addDays, toLocal } from '@tbl/domain';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Button, Empty, Loaded, Note } from '@/components/ui';
import { ApiFailure, ask, send, unanswered } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { type Catalog, type Outlet, useCatalog } from '../public/catalog.ts';
import { NotOpen, SiteNotice } from '../public/parts.tsx';
import { Details } from './details.tsx';
import { missingGroups, type Plan, readPlan, writePlan } from './plan.ts';
import { ChooseServices } from './services.tsx';
import { Summary } from './summary.tsx';
import { ChooseTime } from './time.tsx';

export interface Quote {
  id: string;
  total: number;
  totalMax: number;
  priceState: 'agreed' | 'estimate';
  minutes: number;
  deposit: number;
  expiresAt: number;
  policyId: string | null;
  lines: { serviceId: string; title: Bilingual; price: number; priceMax: number; priceType: string; minutes: number; options: Bilingual[] }[];
}
export interface Availability {
  quote: Quote;
  date: string;
  timeZone: string;
  slots: { offerId: string; start: number; end: number; staff: { id: string | null; name: string | null }[] }[];
  next: string[];
}
/** Kept in this history entry only, so reloading keeps the held time and closing the page forgets it. */
export interface Held {
  holdId: string;
  expiresAt: string;
  start: number;
  end: number;
  quote: Quote;
  staff: (string | null)[];
}

const STEPS = ['services', 'time', 'details'] as const;

export default function BookPage() {
  const q = useCatalog();
  const { t } = useI18n();
  const { session } = useSession();
  return (
    <div className="mx-auto w-full max-w-6xl px-5 py-8 pb-16 lg:pt-12">
      <Loaded query={q}>
        {(c) => {
          if (!c.branch) return <NotOpen />;
          if (session?.user?.kind === 'staff')
            return (
              <Empty
                title={t('booking.staff')}
                action={
                  <Button asChild>
                    <Link to="/team/calendar">{t('booking.staff_go')}</Link>
                  </Button>
                }
              >
                {t('booking.staff_hint')}
              </Empty>
            );
          if (!c.branch.onlineBooking || !c.services.length) return <Empty title={t('booking.closed')}>{t('site.booking_by_phone')}</Empty>;
          return <Flow key={c.branch.id} catalog={c} branch={c.branch} />;
        }}
      </Loaded>
    </div>
  );
}

function Flow({ catalog: c, branch: b }: { catalog: Catalog; branch: Outlet }) {
  const { t, problem } = useI18n();
  const [params] = useSearchParams();
  const location = useLocation();
  const go = useNavigate();
  const read = (from: URLSearchParams): Plan => {
    const raw = readPlan(from);
    // A retired service or option in an old link is left out instead of failing later.
    return {
      branch: b.slug,
      date: raw.date,
      picks: raw.picks.flatMap((p) => {
        const s = c.services.find((x) => x.id === p.serviceId);
        if (!s) return [];
        const able = c.specialists.some((x) => x.id === p.staffId && x.serviceIds.includes(s.id));
        return [{ ...p, staffId: able ? p.staffId : null, optionIds: p.optionIds.filter((o) => s.options.some((x) => x.id === o)) }];
      }),
    };
  };
  const plan = read(params);
  // The screen follows the address a moment later. Two quick taps on a slow phone both start from the address, so neither undoes the other.
  const newest = () => read(new URLSearchParams(window.location.search));
  const today = toLocal(Math.floor(Date.now() / 1000), b.timeZone).date;
  const date = plan.date >= today && plan.date <= addDays(today, b.horizonDays) ? plan.date : today;
  const ready =
    plan.picks.length > 0 && plan.picks.every((p) => !missingGroups(c.services.find((s) => s.id === p.serviceId) ?? ({ options: [] as never[] } as never), p.optionIds).length);
  const held = (location.state as { held?: Held } | null)?.held ?? null;
  const asked = params.get('step');
  const step = asked === 'details' && held ? 'details' : (asked === 'time' || asked === 'details') && ready ? 'time' : 'services';
  const [notice, setNotice] = useState<string | null>(null);
  const [taken, setTaken] = useState<string | null>(null);
  const [holding, setHolding] = useState<number | null>(null);
  const latest = useRef<string | null>(held?.holdId ?? null);
  /** The last hold that got no answer. Asking for it again returns that hold instead of finding the time taken by it. */
  const asking = useRef<{ print: string; key: string } | null>(null);

  const to = (next: Plan, at: (typeof STEPS)[number], opts: { replace?: boolean; held?: Held } = {}) => {
    const p = writePlan(next);
    if (at !== 'services') p.set('step', at);
    go(
      { pathname: '/book', search: `?${p}` },
      {
        replace: opts.replace ?? false,
        preventScrollReset: opts.replace ?? false,
        state: opts.held ? { held: opts.held } : null,
      },
    );
  };

  const times = useQuery({
    queryKey: ['availability', b.id, plan.picks, date],
    queryFn: () => ask<Availability>('/v1/availability', { branchId: b.id, selections: plan.picks, date }),
    enabled: step === 'time',
    staleTime: 15_000,
    gcTime: 60_000,
  });

  // Nobody chose a day yet, and today has no time left, as happens every evening: open on the first day that has one.
  const [jumped, setJumped] = useState('');
  const free = !plan.date && times.data && !times.data.slots.length ? times.data.next[0] : undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: moves once, when that day becomes known
  useEffect(() => {
    const now = newest();
    // A day picked in the meantime stays.
    if (step !== 'time' || !free || now.date) return;
    setJumped(free);
    to({ ...now, date: free }, 'time', { replace: true });
  }, [step, free]);

  // Each step is its own page for a screen reader: focus goes to its heading.
  const heading = useRef<HTMLDivElement>(null);
  const seen = useRef(step);
  useEffect(() => {
    if (seen.current === step) return;
    seen.current = step;
    scrollTo(0, 0);
    heading.current?.querySelector('h1')?.focus({ preventScroll: true });
  }, [step]);

  const hold = async (start: number) => {
    const a = times.data;
    const slot = a?.slots.find((s) => s.start === start);
    if (!a || !slot) return;
    setHolding(start);
    setNotice(null);
    setTaken(null);
    const body = { branchId: b.id, quoteId: a.quote.id, offerId: slot.offerId, replaces: latest.current };
    const print = JSON.stringify(body);
    if (asking.current?.print !== print) asking.current = { print, key: crypto.randomUUID() };
    try {
      const h = await send<{ holdId: string; expiresAt: string; start: number; end: number }>('POST', '/v1/holds', body, asking.current.key);
      asking.current = null;
      latest.current = h.holdId;
      // Someone who has left this step, or the page, is not pulled back. The held time runs out by itself.
      if (window.location.pathname !== location.pathname || !new URLSearchParams(window.location.search).get('step')) return;
      to({ ...plan, date }, 'details', { held: { ...h, quote: a.quote, staff: slot.staff.map((s) => s.name) } });
    } catch (e) {
      // The page keeps every choice. Only the times are read again.
      setTaken(problem(e));
      if (!unanswered(e)) asking.current = null;
      if (e instanceof ApiFailure && e.status === 409) await times.refetch();
      // The button that was pressed is gone, so the keyboard continues at the times that are left.
      const hours = document.getElementById('hour');
      hours?.focus({ preventScroll: true });
      hours?.scrollIntoView({ block: 'start' });
    } finally {
      setHolding(null);
    }
  };

  const lost = (why: string) => {
    latest.current = null;
    setNotice(why);
    void times.refetch();
    to({ ...plan, date }, 'time', { replace: true });
  };

  const n = STEPS.indexOf(step) + 1;
  return (
    <div className="lg:grid lg:grid-cols-[1fr_20rem] lg:gap-14">
      <div ref={heading} className="min-w-0 pb-28 lg:pb-0">
        <p className="mb-1 text-muted-foreground">{t('booking.step', { n, of: STEPS.length })}</p>
        <PageHeader title={t(`booking.title_${step}`)} />
        {step !== 'details' && <SiteNotice catalog={c} className="mb-6" />}
        {notice && (
          <Note tone="attention" live className="mb-6">
            {notice}
          </Note>
        )}
        {step === 'services' && <ChooseServices catalog={c} plan={plan} onPlan={(change) => to(change(newest()), 'services', { replace: true })} />}
        {step === 'time' && (
          <ChooseTime
            outlet={b}
            plan={plan}
            date={date}
            today={today}
            query={times}
            holding={holding}
            taken={taken}
            firstFree={jumped === date}
            onDate={(d) => {
              setNotice(null);
              setTaken(null);
              setJumped('');
              to({ ...plan, date: d }, 'time', { replace: true });
            }}
            onHold={hold}
          />
        )}
        {step === 'details' && held && <Details held={held} outlet={b} catalog={c} plan={plan} onLost={lost} />}
      </div>
      <Summary
        catalog={c}
        plan={plan}
        held={step === 'details' ? held : null}
        quote={step === 'time' ? (times.data?.quote ?? null) : null}
        action={
          step === 'services' ? (
            <Button
              size="lg"
              disabled={!ready}
              onClick={() => {
                setNotice(null);
                to(newest(), 'time');
              }}
            >
              {t('booking.find_time')}
            </Button>
          ) : (
            <Button variant="outline" onClick={() => (step === 'details' ? to({ ...plan, date }, 'time') : to({ ...plan, date: jumped === date ? '' : date }, 'services'))}>
              {t(step === 'details' ? 'booking.other_time' : 'booking.edit_services')}
            </Button>
          )
        }
      />
    </div>
  );
}
