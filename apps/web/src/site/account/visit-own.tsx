import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import { LoadedPage } from '@/components/page';
import { Loading } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { Page, SignInNeeded, useClient } from './parts.tsx';
import { type ClientVisit, VisitView } from './visit-view.tsx';

/** One of the signed-in client's own visits. */
export default function OwnVisitPage() {
  const { t } = useI18n();
  const { visitId = '' } = useParams();
  const { search } = useLocation();
  const { client, loading } = useClient();
  const [fresh, setFresh] = useState('');
  const q = useQuery({
    queryKey: ['client-visit', visitId],
    queryFn: () => get<ClientVisit>(`/v1/visits/${encodeURIComponent(visitId)}`),
    enabled: client !== null,
    refetchInterval: (x) => (x.state.data?.state === 'held' ? 30_000 : false),
  });
  if (loading)
    return (
      <Page>
        <Loading />
      </Page>
    );
  if (!client) return <SignInNeeded title={t('account.your_visit')} next={`/visits/${visitId}${search}`} />;
  const back = (
    <Link to="/visits" className="mb-2 inline-flex min-h-11 items-center underline underline-offset-4">
      {t('account.all_visits')}
    </Link>
  );
  return (
    <Page>
      <LoadedPage query={q} title={t('account.your_visit')} back={back}>
        {(v) => (
          <VisitView
            visit={v}
            byLink={false}
            back={back}
            onChanged={() => void q.refetch()}
            fresh={fresh}
            onToken={(token) => {
              setFresh(token);
              void q.refetch();
            }}
          />
        )}
      </LoadedPage>
    </Page>
  );
}
