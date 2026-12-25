import { addDays } from '@tbl/domain';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { DayStrip } from '@/components/day-strip';
import { Button, Field, Input } from '@/components/ui';
import { useI18n } from '@/lib/i18n';

/** A day from `min` on: one tap within the week on screen, arrows for the weeks around it, and the date field for anything further away. */
export function DayPicker({ value, min, required, onValue }: { value: string; min: string; required?: boolean; onValue(day: string): void }) {
  const { t } = useI18n();
  // Most days are near, so the week starts at the first possible day and only follows a day outside it.
  const [week, setWeek] = useState(min);
  const from = value >= min && (value < week || value > addDays(week, 6)) ? value : week;
  const move = (by: number) => {
    const next = addDays(from, by);
    const to = next < min ? min : next;
    setWeek(to);
    onValue(to);
  };
  return (
    <div className="grid gap-4">
      <div className="flex max-w-xl items-end justify-between gap-2">
        <Field label={t('common.date')} className="w-56 min-w-0">
          <Input type="date" required={required} min={min} value={value} onChange={(e) => onValue(e.target.value)} />
        </Field>
        <div className="flex gap-2">
          <Button variant="outline" size="icon" aria-label={t('booking.week_before')} disabled={from <= min} onClick={() => move(-7)}>
            <ChevronLeft aria-hidden />
          </Button>
          <Button variant="outline" size="icon" aria-label={t('booking.week_after')} onClick={() => move(7)}>
            <ChevronRight aria-hidden />
          </Button>
        </div>
      </div>
      <DayStrip
        label={t('booking.day')}
        days={Array.from({ length: 7 }, (_, i) => addDays(from, i))}
        value={value}
        onValue={(d) => {
          setWeek(from);
          onValue(d);
        }}
      />
    </div>
  );
}
