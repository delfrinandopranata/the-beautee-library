import type { ReactNode } from 'react';
import { homeZone } from '@/lib/currency';
import { useI18n } from '@/lib/i18n';
import { type Catalog, duration } from '../public/catalog.ts';
import type { Held, Quote } from './book.tsx';
import { type Plan, priceOf } from './plan.ts';

/** What has been chosen and what it costs, beside the page on a desk and docked at the bottom on a phone. */
export function Summary({ catalog: c, plan, quote, held, action }: { catalog: Catalog; plan: Plan; quote: Quote | null; held: Held | null; action: ReactNode }) {
  const { t, pick, priceRange, date, time } = useI18n();
  const zone = c.branch?.timeZone ?? homeZone();
  const lines = plan.picks.flatMap((p) => {
    const s = c.services.find((x) => x.id === p.serviceId);
    if (!s) return [];
    return [{ service: s, ...priceOf(s, p.optionIds), options: s.options.filter((o) => p.optionIds.includes(o.id)), staff: c.specialists.find((x) => x.id === p.staffId)?.name }];
  });
  const agreed = held?.quote ?? quote;
  const min = agreed?.total ?? lines.reduce((a, l) => a + l.min, 0);
  const max = agreed?.totalMax ?? lines.reduce((a, l) => a + l.max, 0);
  const minutes = agreed?.minutes ?? lines.reduce((a, l) => a + l.minutes, 0);
  const open = lines.some((l) => l.service.priceType !== 'fixed');
  const total = lines.length ? priceRange(min, max) : '';
  const when = held && `${date(held.start, zone, 'medium')}, ${time(held.start, zone)}`;
  return (
    <>
      <aside aria-label={t('booking.summary')} className="hidden lg:block">
        <div className="sticky top-8 grid gap-4 rounded-xl bg-secondary p-5 text-secondary-foreground">
          <h2>{t('booking.summary')}</h2>
          {lines.length ? (
            <ol className="grid gap-3">
              {lines.map((l, n) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the same service can be chosen twice, so its place is its identity
                <li key={`${l.service.id}-${n}`}>
                  <p className="flex justify-between gap-3 font-bold">
                    <span>{pick(l.service.name)}</span>
                    <span className="tabular shrink-0">{priceRange(l.min, l.max)}</span>
                  </p>
                  {(l.options.length > 0 || held?.staff[n] || l.staff) && (
                    <p className="text-sm">{[...l.options.map((o) => pick(o.name)), held?.staff[n] ?? l.staff].filter(Boolean).join(', ')}</p>
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <p>{t('booking.nothing_yet')}</p>
          )}
          {lines.length > 0 && (
            <div className="border-t border-input pt-3">
              {when && <p className="font-bold">{when}</p>}
              <p className="flex justify-between gap-3 text-lg font-bold">
                <span>{t(open ? 'booking.estimate' : 'common.total')}</span>
                <span className="tabular">{total}</span>
              </p>
              <p>{duration(t, minutes)}</p>
              {open && <p className="mt-2 text-sm">{t('booking.estimate_hint')}</p>}
            </div>
          )}
          <div className="grid">{action}</div>
        </div>
      </aside>
      <div
        data-dock
        className="@container fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card px-5 pt-3 pb-safe sm:short:pt-1.5 sm:short:pb-[max(env(safe-area-inset-bottom),0.375rem)] lg:hidden"
      >
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
          {/* With large text the button moves below, so the price is never broken into letters. The second line, which the page repeats, makes room. */}
          <div className="min-w-0 flex-1 basis-16">
            {lines.length ? (
              <>
                <p className="tabular font-bold">{total}</p>
                <p className="truncate text-sm text-muted-foreground @max-[14rem]:hidden">{when ?? `${t('booking.services_n', { n: lines.length })}, ${duration(t, minutes)}`}</p>
              </>
            ) : (
              <p className="text-muted-foreground">{t('booking.nothing_yet')}</p>
            )}
          </div>
          <div className="shrink-0">{action}</div>
        </div>
      </div>
    </>
  );
}
