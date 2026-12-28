import { Missing } from '@/components/mistakes';
import { Field, Input, Select } from '@/components/ui';
import { type MessageKey, useI18n } from '@/lib/i18n';

/** When someone on the waiting list could come. */
export interface WishValue {
  dateFrom: string;
  dateTo: string;
  minuteFrom: number;
  minuteTo: number;
  weekdays: number[];
}

const PARTS = [
  { value: 'any', from: 0, to: 1440 },
  { value: 'morning', from: 0, to: 720 },
  { value: 'afternoon', from: 720, to: 1020 },
  { value: 'evening', from: 1020, to: 1440 },
] as const;
const WEEK = [1, 2, 3, 4, 5, 6, 0];
/** A Sunday, so weekday n is this date plus n days. */
const dayName = (n: number) => `2024-01-0${n === 0 ? 7 : n}`;

export const wishProblem = (w: WishValue): MessageKey | null =>
  !w.dateFrom || !w.dateTo || w.dateFrom > w.dateTo ? 'error.date_order' : w.weekdays.length === 0 ? 'wish.need_day' : null;

/** The dates and the days, each as a part of the form around them. */
export const wishParts = (w: WishValue, t: (key: MessageKey) => string) => [
  { place: 'wish-dates', label: t('wish.from'), wrong: wishProblem(w) === 'error.date_order' },
  { place: 'wish-days', label: t('wish.days'), wrong: wishProblem(w) === 'wish.need_day' },
];

const partOf = (w: WishValue) => PARTS.find((p) => p.from === w.minuteFrom && p.to === w.minuteTo);

export function WishFields({ value: w, onValue, min }: { value: WishValue; onValue(w: WishValue): void; min: string }) {
  const { t, localDate } = useI18n();
  const problem = wishProblem(w);
  return (
    <div className="grid gap-4">
      <div id="wish-dates" className="grid gap-4 sm:grid-cols-2">
        <Field label={t('wish.from')}>
          <Input
            type="date"
            required
            min={min}
            value={w.dateFrom}
            onChange={(e) => onValue({ ...w, dateFrom: e.target.value, dateTo: [e.target.value, w.dateTo].sort()[1] ?? w.dateTo })}
          />
        </Field>
        <Field label={t('wish.to')} error={problem === 'error.date_order' ? t(problem) : undefined}>
          <Input type="date" required min={w.dateFrom || min} value={w.dateTo} onChange={(e) => onValue({ ...w, dateTo: e.target.value })} />
        </Field>
      </div>
      <Field label={t('wish.part')} className="sm:max-w-64">
        <Select
          value={partOf(w)?.value ?? 'any'}
          onChange={(e) => {
            const p = PARTS.find((x) => x.value === e.target.value) ?? PARTS[0];
            onValue({ ...w, minuteFrom: p.from, minuteTo: p.to });
          }}
        >
          {PARTS.map((p) => (
            <option key={p.value} value={p.value}>
              {t(`wish.part.${p.value}`)}
            </option>
          ))}
        </Select>
      </Field>
      <fieldset id="wish-days" aria-describedby={problem === 'wish.need_day' ? 'wish-days-error' : undefined} className="grid gap-2">
        <legend className="mb-1.5 font-bold">{t('wish.days')}</legend>
        <div className="flex flex-wrap gap-2">
          {WEEK.map((d) => (
            <label
              key={d}
              className="flex min-h-11 items-center gap-2 rounded-full border border-input bg-card px-4 py-2 has-[:checked]:border-primary has-[:checked]:bg-secondary has-[:checked]:font-bold"
            >
              <input
                type="checkbox"
                className="size-4 accent-[var(--primary)]"
                checked={w.weekdays.includes(d)}
                onChange={(e) => onValue({ ...w, weekdays: e.target.checked ? [...w.weekdays, d].sort() : w.weekdays.filter((x) => x !== d) })}
              />
              {localDate(dayName(d), 'weekday')}
            </label>
          ))}
        </div>
        {problem === 'wish.need_day' && <Missing id="wish-days-error">{t(problem)}</Missing>}
      </fieldset>
    </div>
  );
}

export function WishText({ value: w }: { value: WishValue }) {
  const { t, localDate } = useI18n();
  const dates = w.dateFrom === w.dateTo ? localDate(w.dateFrom) : t('wish.dates', { from: localDate(w.dateFrom, 'short'), to: localDate(w.dateTo, 'short') });
  const part = partOf(w);
  const days =
    w.weekdays.length === 7
      ? ''
      : WEEK.filter((d) => w.weekdays.includes(d))
          .map((d) => localDate(dayName(d), 'weekday'))
          .join(', ');
  return <>{[dates, part && part.value !== 'any' ? t(`wish.part.${part.value}`).toLowerCase() : '', days].filter(Boolean).join(', ')}</>;
}
