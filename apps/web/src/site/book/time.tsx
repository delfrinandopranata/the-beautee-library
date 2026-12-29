import type { UseQueryResult } from '@tanstack/react-query';
import { addDays, toLocal, weekday } from '@tbl/domain';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { DayStrip } from '@/components/day-strip';
import { Button, Field, Input, Loaded, Note, Select } from '@/components/ui';
import { TimeChoices } from '@/components/visits';
import { useI18n } from '@/lib/i18n';
import type { Outlet } from '../public/catalog.ts';
import type { Availability } from './book.tsx';
import { type Plan, writePlan } from './plan.ts';

type Slot = Availability['slots'][number];

/** Full hours that leave some times out and some in. The one that was chosen stays, also on a day where it makes no difference. */
const hoursFor = (ends: number[], chosen: number) =>
  Array.from({ length: 24 }, (_, h) => (h + 1) * 60).filter((m) => m === chosen || (ends.some((e) => e <= m) && ends.some((e) => e > m)));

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
  const waitlist = plan.picks.length > 0 && `/waitlist?${writePlan({ ...plan, branch: b.slug, date })}`;
  // Kept while the client looks at other days: a train or a school run leaves at the same hour.
  const [doneBy, setDoneBy] = useState(0);
  const endOf = (s: Slot) => toLocal(s.start, b.timeZone).minute + (s.end - s.start) / 60;
  const clock = (s: Slot, minute: number) => time(s.start + (minute - toLocal(s.start, b.timeZone).minute) * 60, b.timeZone);
  const fits = (s: Slot) => !doneBy || endOf(s) <= doneBy;
  const slots = query.data?.slots.filter(fits) ?? [];
  const chosen = slots.find((s) => s.start === picked);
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
        <Field label={t('booking.other_date')} className="max-w-80 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 max-[20rem]:grid-cols-1">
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
            ? `${firstFree ? `${t('booking.first_free')} ` : ''}${t('booking.times_found', { n: slots.length, date: localDate(date, 'full') })}`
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
                <DoneBy hours={hoursFor(a.slots.map(endOf), doneBy).map((m) => ({ minute: m, text: a.slots[0] ? clock(a.slots[0], m) : '' }))} value={doneBy} onValue={setDoneBy} />
                {slots.length === 0 && a.slots[0] && (
                  <p>
                    {t('booking.done_by_none', { time: clock(a.slots[0], doneBy) })}{' '}
                    <Button variant="link" onClick={() => setDoneBy(0)}>
                      {t('booking.done_by_all')}
                    </Button>
                  </p>
                )}
                <TimeChoices label={t('booking.time')} starts={slots.map((s) => s.start)} zone={b.timeZone} value={picked} onValue={setPicked} />
                {chosen && (
                  <div className="sticky bottom-24 z-20 rounded-lg shadow-lg max-[20rem]:bottom-28 lg:bottom-4">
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

/** For someone who has to be somewhere afterwards. */
function DoneBy({ hours, value, onValue }: { hours: { minute: number; text: string }[]; value: number; onValue(minute: number): void }) {
  const { t } = useI18n();
  return (
    hours.length > 0 && (
      <Field label={t('booking.done_by')} className="max-w-80 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 max-[20rem]:grid-cols-1">
        <Select value={value} onChange={(e) => onValue(Number(e.target.value))}>
          <option value={0}>{t('booking.done_by_any')}</option>
          {hours.map((h) => (
            <option key={h.minute} value={h.minute}>
              {h.text}
            </option>
          ))}
        </Select>
      </Field>
    )
  );
}
