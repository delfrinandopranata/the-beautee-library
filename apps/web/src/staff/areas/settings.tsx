import { Scissors, Store } from 'lucide-react';
import { lazy } from 'react';
import type { StaffRoute } from '../routes.tsx';

export const settingsRoutes: StaffRoute[] = [
  {
    path: 'outlet',
    component: lazy(() => import('../settings/outlet.tsx')),
    permissions: ['branch.manage'],
    nav: { group: 'settings', label: 'settings.outlet', icon: Store, order: 1 },
  },
  {
    path: 'services',
    component: lazy(() => import('../menu/services.tsx')),
    permissions: ['catalog.manage'],
    nav: { group: 'settings', label: 'menu.title', icon: Scissors, order: 2 },
  },
  {
    path: 'services/price-list',
    component: lazy(() => import('../menu/price-list.tsx')),
    permissions: ['catalog.manage'],
  },
  {
    path: 'services/:serviceId',
    component: lazy(() => import('../menu/editor.tsx')),
    permissions: ['catalog.manage'],
  },
];
