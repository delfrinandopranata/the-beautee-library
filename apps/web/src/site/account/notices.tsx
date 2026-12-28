import { useInfiniteQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router';
import { AlertChoice } from '@/components/alerts';
import { PageHeader } from '@/components/chrome';
import { type Notice, useNoticeText } from '@/components/notices';
import { Badge, Button, Empty, Loaded } from '@/components/ui';
import { get } from '@/lib/api';
import { homeZone } from '@/lib/currency';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { Page, SignInNeeded, ToAccount, useClient, WhoIsHere } from './parts.tsx';

export default function NoticesPage() {
  const { t } = useI18n();
  const { client, unknown } = useClient();
  if (unknown) return <WhoIsHere title={t('account.notices')} />;
  return client ? <Inbox /> : <SignInNeeded title={t('account.notices')} next="/account/notices" />;
}

/** News about what a client can still use. */
const PREPAID = /^(package|membership|credit)_/;

/** Where a message from the salon leads: the page to book, already filled in, or the visit it asks about. */
const booking = (n: Notice) => (n.kind === 'outreach' && typeof n.params.book === 'string' && n.params.book.startsWith('/book?') ? n.params.book : null);

const target = (n: Notice) =>
  booking(n) ??
  (n.kind === 'privacy_answered' ? '/privacy' : null) ??
  (PREPAID.test(n.kind)
    ? '/account/prepaid'
    : n.kind === 'waitlist_offer' && n.params.offerId
      ? `/offer/${n.params.offerId}`
      : n.visitId
        ? `/visits/${n.visitId}${n.kind === 'visit_feedback' || n.kind === 'review_answered' ? '?review' : ''}`
        : null);

function Inbox() {
  const { t, date, time } = useI18n();
  const text = useNoticeText();
  const q = useInfiniteQuery({
    queryKey: ['my-notices'],
    queryFn: ({ pageParam }) => get<{ items: Notice[]; next: string | null }>(`/v1/me/notices?limit=30${pageParam ? `&cursor=${pageParam}` : ''}`),
    initialPageParam: '',
    getNextPageParam: (p) => p.next,
  });
  const { run } = useAction({ refresh: [['notices']], success: null, quiet: true });
  const seen = useRef('');
  const newest = q.data?.pages[0]?.items[0];
  // Opening the page is reading it. The marks stay visible until the next visit.
  useEffect(() => {
    if (!newest?.unread || seen.current === newest.id) return;
    seen.current = newest.id;
    run({ path: '/v1/me/notices/read', body: { upTo: newest.id } });
  }, [newest, run]);
  return (
    <Page>
      <PageHeader title={t('account.notices')} back={<ToAccount />} />
      <AlertChoice className="mb-8" />
      <Loaded query={q}>
        {({ pages }) => {
          const items = pages.flatMap((p) => p.items);
          if (!items.length) return <Empty title={t('account.notices_empty')}>{t('account.notices_empty_hint')}</Empty>;
          return (
            <>
              <ul className="border-t border-border">
                {items.map((n) => {
                  const to = target(n);
                  const zone = n.timeZone ?? homeZone();
                  return (
                    <li key={n.id} className="grid gap-1 border-b border-border py-4">
                      <p className="flex items-center gap-3 text-sm text-muted-foreground">
                        <span className="tabular">
                          {date(n.at, zone)}, {time(n.at, zone)}
                        </span>
                        {n.unread && <Badge tone="strong">{t('notice.new')}</Badge>}
                      </p>
                      <p className="whitespace-pre-line">{text(n)}</p>
                      {to && (
                        <p className="flex flex-wrap gap-x-6">
                          <Link to={to} className="inline-flex min-h-11 items-center underline underline-offset-4">
                            {t(
                              booking(n)
                                ? 'crm.notice_book'
                                : n.kind === 'privacy_answered'
                                  ? 'crm.answer_see'
                                  : n.kind === 'waitlist_offer'
                                    ? 'account.offer_see'
                                    : n.kind === 'visit_feedback'
                                      ? 'crm.review_write'
                                      : n.kind === 'review_answered'
                                        ? 'crm.answer_see'
                                        : n.kind === 'package_ending' || n.kind === 'package_continued'
                                          ? 'account.pack_see'
                                          : PREPAID.test(n.kind)
                                            ? 'fin.my_prepaid'
                                            : 'account.visit_see',
                            )}
                          </Link>
                          {n.kind === 'outreach' && (
                            <Link to="/privacy" className="inline-flex min-h-11 items-center text-muted-foreground underline underline-offset-4">
                              {t('crm.notice_choose')}
                            </Link>
                          )}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
              {q.hasNextPage && (
                <Button variant="outline" className="mt-4" busy={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>
                  {t('account.notices_more')}
                </Button>
              )}
            </>
          );
        }}
      </Loaded>
    </Page>
  );
}
