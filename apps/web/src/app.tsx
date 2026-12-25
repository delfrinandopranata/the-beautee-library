import { type ComponentType, lazy, Suspense } from 'react';
import { createBrowserRouter, isRouteErrorResponse, type RouteObject, useRouteError } from 'react-router';
import { Missing, Spread } from '@/components/page';
import { Button, Loading, Note } from '@/components/ui';
import { loadTeamTexts, useI18n } from '@/lib/i18n';
import { accountRoutes } from './site/account-routes.tsx';
import type { PageHandle } from './site/page.tsx';
import { publicRoutes } from './site/public-routes.tsx';
import { SiteShell } from './site/shell.tsx';

const page = (load: () => Promise<{ default: ComponentType }>) => {
  const Page = lazy(load);
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-5xl p-6">
          <Loading />
        </div>
      }
    >
      <Page />
    </Suspense>
  );
};

/** A screen of the team, together with the texts that guests do not download. */
const teamPage = (load: () => Promise<{ default: ComponentType }>) => page(async () => (await Promise.all([load(), loadTeamTexts()]))[0]);

/** A failed page keeps the rest of the app usable. A stale download after an update is fixed by reloading. */
function RouteFailed() {
  const error = useRouteError();
  const { t } = useI18n();
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFound />;
  return (
    <main className="mx-auto max-w-xl p-6">
      <Note tone="destructive" live title={t('site.page_failed')} action={<Button onClick={() => location.reload()}>{t('site.reload')}</Button>}>
        {t('site.page_failed_hint')}
      </Note>
    </main>
  );
}

function NotFound() {
  const { t } = useI18n();
  return (
    <Spread>
      <Missing
        title={t('site.not_found')}
        action={
          <Button asChild>
            <a href="/">{t('site.go_home')}</a>
          </Button>
        }
      >
        {t('site.not_found_hint')}
      </Missing>
    </Spread>
  );
}

const routes: RouteObject[] = [
  {
    errorElement: <RouteFailed />,
    children: [
      { path: '/setup', element: teamPage(() => import('./staff/access/setup.tsx')) },
      { path: '/team/login', element: teamPage(() => import('./staff/access/login.tsx')) },
      { path: '/team/invite', element: teamPage(() => import('./staff/access/invite.tsx')) },
      { path: '/team/reset', element: teamPage(() => import('./staff/access/reset.tsx')) },
      { path: '/team/*', element: teamPage(() => import('./staff/shell/app.tsx')) },
      { element: <SiteShell />, children: [...publicRoutes, ...accountRoutes, { path: '*', element: <NotFound /> }] },
    ],
  },
];

export const router = createBrowserRouter(routes);

/** Fetch the guest page in the address, so the first drawing has it. A slow or failed page is left to its own loading sign. */
export async function openFirst(): Promise<void> {
  const pages = router.state.matches.flatMap((m) => (m.route.handle ? [(m.route.handle as PageHandle).open()] : []));
  await Promise.race([Promise.allSettled(pages), new Promise((done) => setTimeout(done, 1000))]);
}
