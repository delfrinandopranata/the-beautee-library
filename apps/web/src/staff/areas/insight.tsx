import { Clock, LayoutDashboard, Percent, ShieldCheck, TableProperties, UserRoundCheck } from 'lucide-react';
import { lazy } from 'react';
import type { StaffRoute } from '../routes.tsx';

const nav = (label: `insight.${'overview' | 'capacity' | 'retention' | 'margin' | 'custom'}`, icon: typeof Clock, order: number): StaffRoute['nav'] => ({
  group: 'reports',
  label,
  icon,
  order,
});

export const insightRoutes: StaffRoute[] = [
  { path: 'overview', component: lazy(() => import('../insight/overview.tsx')), permissions: ['reports.sales'], nav: nav('insight.overview', LayoutDashboard, 1) },
  { path: 'reports/capacity', component: lazy(() => import('../insight/capacity.tsx')), permissions: ['reports.capacity'], nav: nav('insight.capacity', Clock, 2) },
  { path: 'reports/retention', component: lazy(() => import('../insight/retention.tsx')), permissions: ['reports.capacity'], nav: nav('insight.retention', UserRoundCheck, 3) },
  { path: 'reports/margin', component: lazy(() => import('../insight/margin.tsx')), permissions: ['reports.margin'], nav: nav('insight.margin', Percent, 4) },
  {
    path: 'reports/custom',
    component: lazy(() => import('../insight/custom.tsx')),
    permissions: ['reports.sales', 'reports.capacity', 'stock.manage'],
    nav: nav('insight.custom', TableProperties, 5),
  },
  {
    path: 'privacy',
    component: lazy(() => import('../insight/privacy.tsx')),
    permissions: ['privacy.manage'],
    nav: { group: 'clients', label: 'privacy.desk', icon: ShieldCheck, order: 5 },
  },
];
