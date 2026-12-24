import { type ComponentType, lazy, Suspense } from 'react';
import { createBrowserRouter, isRouteErrorResponse, type RouteObject, useRouteError } from 'react-router';
import { Missing } from '@/components/page';
import { Button, Loading, Note } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { accountRoutes } from './site/account-routes.tsx';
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
    <div className="mx-auto w-full max-w-xl px-5 py-16">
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
    </div>
  );
}

const routes: RouteObject[] = [
  {
    errorElement: <RouteFailed />,
    children: [
      { path: '/setup', element: page(() => import('./staff/access/setup.tsx')) },
      { path: '/team/login', element: page(() => import('./staff/access/login.tsx')) },
      { path: '/team/invite', element: page(() => import('./staff/access/invite.tsx')) },
      { path: '/team/reset', element: page(() => import('./staff/access/reset.tsx')) },
      { path: '/team/*', element: page(() => import('./staff/shell/app.tsx')) },
      { element: <SiteShell />, children: [...publicRoutes, ...accountRoutes, { path: '*', element: <NotFound /> }] },
    ],
  },
];

export const router = createBrowserRouter(routes);
