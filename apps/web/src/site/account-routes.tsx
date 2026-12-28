import type { RouteObject } from 'react-router';
import { page } from './page.tsx';
import { Private } from './private.tsx';

/** The client's own bookings, private visit link and account. */
export const accountRoutes: RouteObject[] = [
  { path: '/queue/:slug', ...page(() => import('./account/board.tsx')) },
  {
    element: <Private />,
    children: [
      { path: '/visit', ...page(() => import('./account/visit-link.tsx')) },
      { path: '/visits', ...page(() => import('./account/visits.tsx')) },
      { path: '/visits/:visitId', ...page(() => import('./account/visit-own.tsx')) },
      { path: '/visits/:visitId/receipt', ...page(() => import('./receipt/receipt.tsx')) },
      { path: '/offer', ...page(() => import('./account/offer.tsx')) },
      { path: '/offer/:offerId', ...page(() => import('./account/offer.tsx')) },
      { path: '/group', ...page(() => import('./account/group.tsx')) },
      { path: '/waitlist', ...page(() => import('./account/waitlist.tsx')) },
      { path: '/gift', ...page(() => import('./receipt/gift.tsx')) },
      { path: '/account', ...page(() => import('./account/account.tsx')) },
      { path: '/account/prepaid', ...page(() => import('./receipt/prepaid.tsx')) },
      { path: '/account/notices', ...page(() => import('./account/notices.tsx')) },
      { path: '/account/reset', ...page(() => import('./account/reset.tsx')) },
    ],
  },
];
