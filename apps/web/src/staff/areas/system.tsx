import { Activity, History, NotebookText } from 'lucide-react';
import { lazy } from 'react';
import type { StaffRoute } from '../routes.tsx';

export const systemRoutes: StaffRoute[] = [
  {
    path: 'day-sheet',
    component: lazy(() => import('../system/day-sheet.tsx')),
    permissions: ['visits.read'],
    nav: { group: 'day', label: 'system.sheet', icon: NotebookText, order: 95 },
  },
  {
    path: 'history',
    component: lazy(() => import('../system/history.tsx')),
    permissions: ['audit.read'],
    nav: { group: 'settings', label: 'audit.title', icon: History, order: 5 },
  },
  {
    path: 'operations',
    component: lazy(() => import('../system/operations.tsx')),
    permissions: ['ops.read'],
    nav: { group: 'settings', label: 'system.title', icon: Activity, order: 6 },
  },
  { path: 'gallery', component: lazy(() => import('../system/gallery.tsx')), permissions: ['ops.read'] },
];
