import type { RouteObject } from 'react-router';
import { page } from './page.tsx';
import Home from './public/home.tsx';

/** Service menu, team profiles and booking. */
export const publicRoutes: RouteObject[] = [
  { path: '/', element: <Home /> },
  { path: '/services/:slug', ...page(() => import('./public/service.tsx')) },
  { path: '/people/:slug', ...page(() => import('./public/person.tsx')) },
  { path: '/book', ...page(() => import('./book/book.tsx')) },
  { path: '/privacy', ...page(() => import('./privacy/privacy-page.tsx'), true) },
];
