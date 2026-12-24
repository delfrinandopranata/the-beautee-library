import { type ComponentType, lazy, Suspense } from 'react';
import type { RouteObject } from 'react-router';
import { Spread } from '@/components/page';
import { Loading } from '@/components/ui';
import { Private } from './private.tsx';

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

/** The client's own bookings, private visit link and account. */
export const accountRoutes: RouteObject[] = [
  { path: '/queue/:slug', element: page(() => import('./account/board.tsx')) },
  {
    element: <Private />,
    children: [
      { path: '/visit', element: page(() => import('./account/visit-link.tsx')) },
      { path: '/visits', element: page(() => import('./account/visits.tsx')) },
      { path: '/visits/:visitId', element: page(() => import('./account/visit-own.tsx')) },
      { path: '/visits/:visitId/receipt', element: page(() => import('./receipt/receipt.tsx')) },
      { path: '/offer', element: page(() => import('./account/offer.tsx')) },
      { path: '/offer/:offerId', element: page(() => import('./account/offer.tsx')) },
      { path: '/group', element: page(() => import('./account/group.tsx')) },
      { path: '/waitlist', element: page(() => import('./account/waitlist.tsx')) },
      { path: '/account', element: page(() => import('./account/account.tsx')) },
      { path: '/account/prepaid', element: page(() => import('./receipt/prepaid.tsx')) },
      { path: '/account/notices', element: page(() => import('./account/notices.tsx')) },
      { path: '/account/reset', element: page(() => import('./account/reset.tsx')) },
    ],
  },
];
