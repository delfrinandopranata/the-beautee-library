import { Store } from 'lucide-react';
import { lazy } from 'react';
import type { StaffRoute } from '../routes.tsx';

export const settingsRoutes: StaffRoute[] = [
  {
    path: 'outlet',
    component: lazy(() => import('../settings/outlet.tsx')),
    permissions: ['branch.manage'],
    nav: { group: 'settings', label: 'settings.outlet', icon: Store, order: 1 },
  },
];
