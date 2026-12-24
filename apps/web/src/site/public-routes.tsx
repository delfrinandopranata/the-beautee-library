import { type ComponentType, lazy, Suspense } from 'react';
import type { RouteObject } from 'react-router';
import { Spread } from '@/components/page';
import { Loading } from '@/components/ui';
import Home from './public/home.tsx';

const page = (load: () => Promise<{ default: ComponentType }>) => {
  const Page = lazy(load);
  return (
    <Suspense
      fallback={
        <Spread>
          <Loading />
        </Spread>
      }
    >
      <Page />
    </Suspense>
  );
};

/** Service menu, team profiles and booking. */
export const publicRoutes: RouteObject[] = [
  { path: '/', element: <Home /> },
  { path: '/services/:slug', element: page(() => import('./public/service.tsx')) },
  { path: '/people/:slug', element: page(() => import('./public/person.tsx')) },
  { path: '/book', element: page(() => import('./book/book.tsx')) },
  { path: '/privacy', element: page(() => import('./privacy/privacy-page.tsx')) },
];
