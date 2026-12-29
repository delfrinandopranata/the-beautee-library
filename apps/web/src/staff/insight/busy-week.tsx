import { Facts } from '@/components/ui';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';
import { clock } from '../clients/campaign-form.tsx';
import { Section } from '../stock/parts.tsx';
import { useFigures } from './format.ts';

export interface BusySlot {
  weekday: number;
  hour: number;
  /** Minutes of all days of the period together. */
  staffed: number;
  booked: number;
}
export const WEEK = [1, 2, 3, 4, 5, 6, 0];
/** A Sunday, so weekday n is this date plus n days. */
export const dayDate = (n: number) => `2026-01-${String(4 + n).padStart(2, '0')}`;
const share = (s: BusySlot) => s.booked / s.staffed;
/** Five steps. The text on each keeps its contrast in both themes, and the number says the same as the shade. */
export const shade = (x: number) => (x === 0 ? '' : x < 0.25 ? 'bg-primary/8' : x < 0.5 ? 'bg-primary/16' : x < 0.75 ? 'bg-primary/28' : 'bg-primary text-primary-foreground');

/** How full each hour of the week was. An hour in which hardly anyone worked is shown, but is never called the fullest or the quietest. */
export function BusyWeek({ slots }: { slots: BusySlot[] }) {
  const { t, number, localDate } = useI18n();
  const { percent } = useFigures();
  if (!slots.length) return null;
  const days = WEEK.filter((d) => slots.some((s) => s.weekday === d));
  const all = slots.map((s) => s.hour);
  const first = Math.min(...all);
  const hours = Array.from({ length: Math.max(...all) - first + 1 }, (_, i) => first + i);
  const by = new Map(slots.map((s) => [s.weekday * 24 + s.hour, s]));
  const ranked = slots.filter((s) => s.staffed >= 30).sort((a, b) => share(b) - share(a) || b.booked - a.booked || b.staffed - a.staffed);
  const top = ranked[0];
  const low = ranked.at(-1);
  // With several empty hours, naming one of them would be chance.
  const empty = ranked.filter((s) => s.booked === 0).length;
  const when = (s: BusySlot) =>
    t('insight.week_when', { day: localDate(dayDate(s.weekday), 'weekday'), from: clock(s.hour * 60), to: clock((s.hour + 1) * 60), share: percent(share(s)) });
  return (
    <Section title={t('insight.week')} hint={t('insight.week_hint')}>
      {top && low && share(top) > share(low) && (
        <Facts
          className="mb-4"
          items={[
            { key: 'top', label: t('insight.week_busiest'), value: when(top) },
            { key: 'low', label: t('insight.week_quietest'), value: empty > 1 ? t('insight.week_empty', { n: empty }) : when(low) },
          ]}
        />
      )}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: with large text the week is wider than the screen, and the keyboard must reach the rest */}
      <section aria-label={t('insight.week')} tabIndex={0} className="overflow-x-auto rounded-xl border border-border bg-card p-2 sm:p-4">
        <table className="tabular w-full min-w-[18.5rem] table-fixed border-separate border-spacing-0.5 text-center text-sm">
          <caption className="sr-only">{t('insight.week')}</caption>
          <thead className="text-muted-foreground">
            <tr>
              <th scope="col" className="w-12 text-left font-normal sm:w-16">
                <span className="sr-only">{t('insight.week_hour')}</span>
              </th>
              {days.map((d) => (
                <th key={d} scope="col" className="whitespace-nowrap pb-1 font-normal">
                  {localDate(dayDate(d), 'dayname')}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {hours.map((h) => (
              <tr key={h}>
                <th scope="row" className="sticky left-0 bg-card text-left font-normal text-muted-foreground">
                  {clock(h * 60)}
                </th>
                {days.map((d) => {
                  const s = by.get(d * 24 + h);
                  return (
                    <td key={d} className={cn('h-8 rounded-sm', s && shade(share(s)))}>
                      {s ? (
                        number(Math.round(share(s) * 100))
                      ) : (
                        <>
                          <span aria-hidden className="text-muted-foreground">
                            –
                          </span>
                          <span className="sr-only">{t('insight.week_off')}</span>
                        </>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </Section>
  );
}
