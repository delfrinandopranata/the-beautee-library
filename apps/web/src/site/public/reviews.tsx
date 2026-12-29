import { useQuery } from '@tanstack/react-query';
import { Star } from 'lucide-react';
import { useState } from 'react';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { ShowMore } from '@/staff/more';

interface Reviews {
  timeZone: string;
  average: number | null;
  count: number;
  waiting: number;
  hidden: { reason: string; n: number }[];
  more: boolean;
  items: { rating: number; body: string; name: string; at: number; reply: string; services: Bilingual[] }[];
}

/** Published reviews with the full count, including how many are hidden, so nothing is quietly left out. */
export function PublicReviews({ branch }: { branch: string }) {
  const { t, pick, date, number } = useI18n();
  const [n, setN] = useState(6);
  const q = useQuery({
    queryKey: ['reviews', branch, n],
    queryFn: () => get<Reviews>(`/v1/reviews?branch=${branch}&limit=${n}`),
    staleTime: 300_000,
    placeholderData: (before) => before,
  });
  const r = q.data;
  if (!r || r.average === null) return null;
  const hidden = r.hidden.reduce((a, h) => a + h.n, 0);
  return (
    <section aria-labelledby="reviews">
      <h2 id="reviews">{t('site.reviews')}</h2>
      <p className="mt-1 text-muted-foreground">
        {t('site.reviews_average', { average: number(r.average), count: r.count })}
        {hidden > 0 && ` ${t('site.reviews_hidden', { n: hidden })}`}
      </p>
      <ul className="mt-5 grid gap-x-10 gap-y-6 md:grid-cols-2">
        {r.items.map((x) => (
          <li key={`${x.at}${x.name}`} className="border-l-2 border-accent pl-4">
            <p className="flex items-center gap-1 text-primary">
              <span className="sr-only">{t('site.stars', { n: x.rating })}</span>
              {[1, 2, 3, 4, 5].map((n) => (
                <Star key={n} aria-hidden className="size-4" fill={n <= x.rating ? 'currentColor' : 'none'} />
              ))}
            </p>
            {x.body && <blockquote className="mt-1 whitespace-pre-line">{x.body}</blockquote>}
            <p className="mt-1 text-sm text-muted-foreground">
              {[x.name || t('site.a_client'), x.services.map(pick).join(', '), date(x.at, r.timeZone)].filter(Boolean).join(', ')}
            </p>
            {x.reply && (
              <p className="mt-2 whitespace-pre-line">
                <span className="font-bold">{t('site.review_reply')}:</span> {x.reply}
              </p>
            )}
          </li>
        ))}
      </ul>
      <ShowMore more={r.more && n < 200} busy={q.isPlaceholderData} {...(r.more ? { end: t('common.shown_first', { n: 200 }) } : {})} onMore={() => setN(n < 50 ? 50 : 200)} />
    </section>
  );
}
