import type { UseQueryResult } from '@tanstack/react-query';
import { addDays, weekday } from '@tbl/domain';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { DayStrip } from '@/components/day-strip';
import { Button, Field, Input, Loaded, Note } from '@/components/ui';
import { TimeChoices } from '@/components/visits';
import { useI18n } from '@/lib/i18n';
import type { Outlet } from '../public/catalog.ts';
import type { Availability } from './book.tsx';
import type { Plan } from './plan.ts';

export function ChooseTime({
  outlet: b,
  plan,
  date,
  today,
  query,
  holding,
  taken,
  firstFree,
  onDate,
  onHold,
}: {
  outlet: Outlet;
  plan: Plan;
  date: string;
  today: string;
  query: UseQueryResult<Availability>;
  holding: number | null;
  /** Why the last chosen time could not be held. */
  taken: string | null;
  /** The page moved to this day by itself, because the days before it have no free time. */
  firstFree: boolean;
  onDate(d: string): void;
  onHold(start: number): void;
}) {
  const { t, localDate, time, zone, money } = useI18n();
  const last = addDays(today, b.horizonDays);
  const [picked, setPicked] = useState<number | null>(null);
  // The strip shows the week around the chosen date.
  const [from, setFrom] = useState(date);
  const start = date < from || date > addDays(from, 6) ? date : from;
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i)).filter((d) => d <= last);
  const closed = (d: string) => !b.hours.some((h) => h.weekday === weekday(d)) || b.closures.some((c) => c.dateFrom <= d && d <= c.dateTo);
  const move = (by: number) => {
    const [to = today] = [today, addDays(start, by), last].sort().slice(1);
    setFrom(to);
    onDate(to);
  };
  const first = plan.picks[0];
  const waitlist =
    first && `/waitlist?branch=${b.slug}&service=${first.serviceId}&options=${first.optionIds.join(',')}${first.staffId ? `&staff=${first.staffId}` : ''}&date=${date}`;
  const chosen = query.data?.slots.find((s) => s.start === picked);
  return (
    <div className="grid gap-8">
      <section aria-labelledby="day" className="grid gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="day" className="max-sm:text-xl">
            {localDate(date, 'full')}
          </h2>
          <div className="flex">
            <Button variant="ghost" size="icon" aria-label={t('booking.week_before')} disabled={start <= today} onClick={() => move(-7)}>
              <ChevronLeft aria-hidden />
            </Button>
            <Button variant="ghost" size="icon" aria-label={t('booking.week_after')} disabled={addDays(start, 7) > last} onClick={() => move(7)}>
              <ChevronRight aria-hidden />
            </Button>
          </div>
        </div>
        <DayStrip
          label={t('booking.day')}
          days={days}
          value={date}
          closed={closed}
          onValue={(d) => {
            setFrom(start);
            setPicked(null);
            onDate(d);
          }}
        />
        <Field label={t('booking.other_date')} className="max-w-80 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3">
          <Input
            type="date"
            min={today}
            max={last}
            value={date}
            onChange={(e) => {
              const v = e.target.value;
              if (v >= today && v <= last) {
                setPicked(null);
                onDate(v);
              }
            }}
          />
        </Field>
      </section>
      <section aria-labelledby="hour" className="grid gap-4">
        <div>
          <h2 id="hour" tabIndex={-1} className="outline-none">
            {t('booking.time')}
          </h2>
          <p className="text-muted-foreground">{t('booking.zone', { branch: b.name, zone: zone(b.timeZone) })}</p>
          {firstFree && <p>{t('booking.first_free')}</p>}
        </div>
        <p role="status" className="sr-only">
          {query.data && !query.isFetching
            ? `${firstFree ? `${t('booking.first_free')} ` : ''}${t('booking.times_found', { n: query.data.slots.length, date: localDate(date, 'full') })}`
            : ''}
        </p>
        {taken && (
          <Note tone="attention" live>
            {taken}
          </Note>
        )}
        <Loaded query={query} rows={2}>
          {(a) =>
            a.slots.length ? (
              <>
                <TimeChoices label={t('booking.time')} starts={a.slots.map((s) => s.start)} zone={b.timeZone} value={picked} onValue={setPicked} />
                {chosen && (
                  <div className="sticky bottom-24 z-20 lg:bottom-4">
                    <Note
                      action={
                        <Button busy={holding !== null} onClick={() => onHold(chosen.start)}>
                          {t('booking.take_time', { time: time(chosen.start, b.timeZone) })}
                        </Button>
                      }
                      title={`${time(chosen.start, b.timeZone)}–${time(chosen.end, b.timeZone)}`}
                    >
                      {[...new Set(chosen.staff.flatMap((s) => (s.name ? [s.name] : [])))].join(', ')}
                      {a.quote.deposit > 0 && <span className="block">{t('booking.deposit_note', { amount: money(a.quote.deposit) })}</span>}
                    </Note>
                  </div>
                )}
                {waitlist && !chosen && (
                  <p className="flex flex-wrap items-center gap-x-2">
                    {t('booking.waitlist_ask')}
                    <Button asChild variant="link">
                      <Link to={waitlist}>{t('booking.waitlist')}</Link>
                    </Button>
                  </p>
                )}
              </>
            ) : (
              <div className="grid gap-4">
                <p>{t(a.next.length ? 'booking.full' : 'booking.none_soon')}</p>
                {a.next.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {a.next.map((d) => (
                      <Button key={d} variant="outline" onClick={() => onDate(d)}>
                        {localDate(d, 'medium')}
                      </Button>
                    ))}
                  </div>
                )}
                {waitlist && (
                  <Button asChild variant="link" className="justify-self-start">
                    <Link to={waitlist}>{t('booking.waitlist')}</Link>
                  </Button>
                )}
              </div>
            )
          }
        </Loaded>
      </section>
    </div>
  );
}
