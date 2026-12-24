import { Star } from 'lucide-react';
import { cn } from '@/lib/cn';
import { useI18n } from '@/lib/i18n';

/** A rating as filled stars, with the number for anyone who cannot see them. */
export function Stars({ rating, className }: { rating: number; className?: string }) {
  const { t } = useI18n();
  return (
    <span role="img" aria-label={t('crm.rating_of', { n: rating })} className={cn('inline-flex gap-0.5', className)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={cn('size-5', n <= rating ? 'fill-primary text-primary' : 'text-input')} aria-hidden />
      ))}
    </span>
  );
}
