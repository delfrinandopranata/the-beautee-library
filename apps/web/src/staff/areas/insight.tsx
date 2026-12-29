import { CalendarRange, ChartNoAxesColumn, Clock, LayoutDashboard, Percent, ShieldCheck, Store, TableProperties, UserRoundCheck } from 'lucide-react';
import { lazy } from 'react';
import type { StaffRoute } from '../routes.tsx';

const nav = (
  label: `insight.${'overview' | 'ahead' | 'months' | 'compare' | 'capacity' | 'retention' | 'margin' | 'custom'}`,
  icon: typeof Clock,
  order: number,
): StaffRoute['nav'] => ({
  group: 'reports',
  label,
  icon,
  order,
});

export const insightRoutes: StaffRoute[] = [
  { path: 'overview', component: lazy(() => import('../insight/overview.tsx')), permissions: ['reports.sales'], nav: nav('insight.overview', LayoutDashboard, 1) },
  { path: 'reports/ahead', component: lazy(() => import('../insight/ahead.tsx')), permissions: ['reports.capacity'], nav: nav('insight.ahead', CalendarRange, 2) },
  { path: 'reports/months', component: lazy(() => import('../insight/months.tsx')), permissions: ['reports.sales'], nav: nav('insight.months', ChartNoAxesColumn, 3) },
  { path: 'reports/outlets', component: lazy(() => import('../insight/outlets.tsx')), permissions: ['reports.sales'], several: true, nav: nav('insight.compare', Store, 4) },
  { path: 'reports/capacity', component: lazy(() => import('../insight/capacity.tsx')), permissions: ['reports.capacity'], nav: nav('insight.capacity', Clock, 5) },
  { path: 'reports/retention', component: lazy(() => import('../insight/retention.tsx')), permissions: ['reports.capacity'], nav: nav('insight.retention', UserRoundCheck, 6) },
  { path: 'reports/margin', component: lazy(() => import('../insight/margin.tsx')), permissions: ['reports.margin'], nav: nav('insight.margin', Percent, 7) },
  {
    path: 'reports/custom',
    component: lazy(() => import('../insight/custom.tsx')),
    permissions: ['reports.sales', 'reports.capacity', 'stock.manage'],
    nav: nav('insight.custom', TableProperties, 8),
  },
  {
    path: 'privacy',
    component: lazy(() => import('../insight/privacy.tsx')),
    permissions: ['privacy.manage'],
    nav: { group: 'clients', label: 'privacy.desk', icon: ShieldCheck, order: 5 },
  },
];
