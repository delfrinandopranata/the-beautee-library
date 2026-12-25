import { Megaphone, Send, Star, UsersRound } from 'lucide-react';
import { lazy } from 'react';
import type { StaffRoute } from '../routes.tsx';

export const clientsRoutes: StaffRoute[] = [
  {
    path: 'clients',
    component: lazy(() => import('../clients/directory.tsx')),
    permissions: ['clients.read'],
    nav: { group: 'clients', label: 'crm.title', icon: UsersRound, order: 1 },
  },
  { path: 'clients/duplicates', component: lazy(() => import('../clients/duplicates.tsx')), permissions: ['clients.merge'] },
  { path: 'clients/:clientId', component: lazy(() => import('../clients/profile.tsx')), permissions: ['clients.read'] },
  {
    path: 'follow-up',
    component: lazy(() => import('../clients/by-hand.tsx')),
    permissions: ['clients.write'],
    nav: { group: 'clients', label: 'crm.by_hand', icon: Send, order: 2 },
  },
  {
    path: 'reviews',
    component: lazy(() => import('../clients/reviews.tsx')),
    permissions: ['reviews.moderate'],
    nav: { group: 'clients', label: 'crm.reviews', icon: Star, order: 3 },
  },
  {
    path: 'marketing',
    component: lazy(() => import('../clients/marketing.tsx')),
    permissions: ['marketing.manage'],
    nav: { group: 'clients', label: 'crm.marketing', icon: Megaphone, order: 4 },
  },
];
