import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { LoadedPage } from '@/components/page';
import { Empty } from '@/components/ui';
import { ApiFailure, get } from '@/lib/api';
import { useAwake } from '@/lib/awake';
import { useI18n } from '@/lib/i18n';
import { Page } from './parts.tsx';

interface Board {
  branch: string;
  timeZone: string;
  asOf: number;
  called: number[];
  waiting: { number: number; estimate: number | null }[];
}

/** The waiting-room screen, also opened on a guest's own phone. Numbers only, never names. */
export default function BoardPage() {
  const { t, time } = useI18n();
  const { slug = '' } = useParams();
  const q = useQuery({ queryKey: ['board', slug], queryFn: () => get<Board>(`/v1/queue/${encodeURIComponent(slug)}`), refetchInterval: 30_000 });
  // The screen on the wall stays on. A guest's own phone may go dark.
  useAwake(window.matchMedia('(min-width: 48rem)').matches);
  if (q.error instanceof ApiFailure && q.error.status === 404 && !q.data)
    return (
      <Page>
        <PageHeader title={t('site.queue')} />
        <Empty title={t('account.board_closed')}>{t('account.board_closed_hint')}</Empty>
      </Page>
    );
  return (
    <Page>
      <LoadedPage query={q} title={t('site.queue')}>
        {(b) => (
          <>
            <PageHeader title={t('account.board', { branch: b.branch })} description={t('account.board_updated', { time: time(b.asOf, b.timeZone) })} />
            <section aria-live="polite" className="mb-8">
              {b.called.length ? (
                <div className="rounded-xl bg-primary px-6 py-5 text-primary-foreground">
                  <h2>{t('account.board_called')}</h2>
                  <p className="tabular mt-1 flex flex-wrap gap-x-8 font-serif text-7xl font-bold leading-none">
                    {b.called.map((n) => (
                      <span key={n}>{n}</span>
                    ))}
                  </p>
                </div>
              ) : (
                <p className="text-lg">{t('account.board_nobody')}</p>
              )}
            </section>
            <h2 className="mb-3">{t('account.board_waiting')}</h2>
            {b.waiting.length ? (
              <ol className="border-t border-border">
                {b.waiting.map((w) => (
                  <li key={w.number} className="flex items-center justify-between gap-4 border-b border-border py-3">
                    <span className="tabular font-serif text-4xl font-bold">{w.number}</span>
                    <span className="tabular text-lg">{w.estimate === null ? t('account.board_ask') : t('account.board_around', { time: time(w.estimate, b.timeZone) })}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-muted-foreground">{t('account.board_empty')}</p>
            )}
            <p className="mt-4 text-muted-foreground">{t('account.board_hint')}</p>
          </>
        )}
      </LoadedPage>
    </Page>
  );
}
