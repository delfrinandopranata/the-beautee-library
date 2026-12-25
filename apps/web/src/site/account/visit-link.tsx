import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useLocation } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { LoadedPage } from '@/components/page';
import { Button, Note } from '@/components/ui';
import { ApiFailure, get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { LinkNeeded, Page, useClient, useLinkToken } from './parts.tsx';
import { type ClientVisit, VisitView } from './visit-view.tsx';

/** A visit opened with its private link: /visit#<token>. */
export default function VisitLinkPage() {
  const { t } = useI18n();
  const link = useLinkToken();
  const { client } = useClient();
  const [fresh, setFresh] = useState('');
  // Set by the booking page. Someone who opens a link they were sent already has it.
  const { state } = useLocation();
  const [booked] = useState(Boolean((state as { booked?: boolean } | null)?.booked));
  const q = useQuery({
    queryKey: ['client-visit', 'link', link.token],
    queryFn: () => get<ClientVisit>('/v1/visit-link'),
    enabled: Boolean(link.token) && link.ready,
    gcTime: 0,
    // A visit waiting for its deposit turns into a confirmed one while the page is open.
    refetchInterval: (x) => (x.state.data?.state === 'held' ? 30_000 : false),
    retry: (n, e) => n < 2 && !(e instanceof ApiFailure && e.status < 500 && e.status > 0),
  });
  if (!link.token || (q.error instanceof ApiFailure && q.error.code === 'link_invalid')) {
    if (!link.token) return <LinkNeeded title={t('account.your_visit')} />;
    return (
      <Page>
        <PageHeader title={t('account.link_over')} description={t('account.link_over_hint')} />
      </Page>
    );
  }
  return (
    <Page>
      <LoadedPage query={q} title={t('account.your_visit')}>
        {(v) => (
          <>
            <VisitView
              visit={v}
              token={link.token}
              byLink
              onChanged={() => void q.refetch()}
              fresh={fresh || (booked ? link.token : '')}
              moved={Boolean(fresh)}
              onToken={(token) => {
                setFresh(token);
                link.replace(token);
              }}
            />
            {client && <KeepInAccount token={link.token} />}
          </>
        )}
      </LoadedPage>
    </Page>
  );
}

/** Holding the private link proves control of the visit. A matching name or phone number never does. */
function KeepInAccount({ token }: { token: string }) {
  const { t } = useI18n();
  const add = useAction<{ linked: number }>({ success: 'account.linked', refresh: [['my-visits']] });
  const mine = useQuery({ queryKey: ['my-visits'], queryFn: () => get<{ upcoming: { id: string }[]; past: { id: string }[] }>('/v1/me/visits') });
  const visit = useQuery({ queryKey: ['client-visit', 'link', token], queryFn: () => get<ClientVisit>('/v1/visit-link'), enabled: false });
  const known = !mine.data || !visit.data || [...mine.data.upcoming, ...mine.data.past].some((v) => v.id === visit.data?.id);
  if (known) return null;
  return (
    <Note
      className="mt-6"
      action={
        <Button variant="outline" busy={add.busy} onClick={() => add.run({ path: '/v1/me/visits/link', body: { token } })}>
          {t('account.link_add')}
        </Button>
      }
    >
      {t('account.link_add_hint')}
    </Note>
  );
}
