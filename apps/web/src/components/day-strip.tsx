import { Check } from 'lucide-react';
import { RadioGroup as R } from 'radix-ui';
import { useI18n } from '@/lib/i18n';

/** A week as one row of days. Where a day would be narrower than a fingertip, such as with large text, the row breaks. */
export function DayStrip({ label, days, value, closed, onValue }: { label: string; days: string[]; value: string; closed?(day: string): boolean; onValue(day: string): void }) {
  const { t, localDate } = useI18n();
  return (
    <R.Root aria-label={label} value={value} onValueChange={onValue} className="grid max-w-xl grid-cols-[repeat(auto-fit,minmax(2.75rem,1fr))] gap-1 sm:gap-2">
      {days.map((d) => {
        const shut = closed?.(d) ?? false;
        return (
          <R.Item
            key={d}
            value={d}
            disabled={shut}
            className="group flex min-h-18 flex-col items-center rounded-lg border border-input bg-card py-1.5 transition-colors hover:bg-secondary disabled:cursor-not-allowed disabled:border-dashed disabled:opacity-60 data-[state=checked]:border-primary data-[state=checked]:bg-secondary data-[state=checked]:shadow-[inset_0_0_0_1px_var(--primary)]"
          >
            <span className="sr-only">
              {localDate(d, 'medium')}
              {shut && `, ${t('site.closed')}`}
            </span>
            <span aria-hidden className="text-sm text-muted-foreground group-data-[state=checked]:text-foreground">
              {localDate(d, 'dayname')}
            </span>
            <span aria-hidden className="tabular text-lg font-bold leading-tight">
              {Number(d.slice(8))}
            </span>
            {shut ? (
              <span aria-hidden className="text-xs">
                {t('site.closed')}
              </span>
            ) : (
              <Check className="invisible size-4 text-primary group-data-[state=checked]:visible" strokeWidth={3} aria-hidden />
            )}
          </R.Item>
        );
      })}
    </R.Root>
  );
}
