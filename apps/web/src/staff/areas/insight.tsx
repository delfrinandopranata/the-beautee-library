import { CalendarRange, ChartNoAxesColumn, Clock, Combine, Hourglass, LayoutDashboard, Percent, ShieldCheck, Store, TableProperties, Timer, UserRoundCheck } from 'lucide-react';
import { lazy } from 'react';
import type { StaffRoute } from '../routes.tsx';

const nav = (
  label: `insight.${'overview' | 'ahead' | 'durations' | 'waits' | 'together' | 'months' | 'compare' | 'capacity' | 'retention' | 'margin' | 'custom'}`,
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
  { path: 'reports/durations', component: lazy(() => import('../insight/durations.tsx')), permissions: ['reports.capacity'], nav: nav('insight.durations', Timer, 6) },
  { path: 'reports/waits', component: lazy(() => import('../insight/waits.tsx')), permissions: ['reports.capacity'], nav: nav('insight.waits', Hourglass, 7) },
  { path: 'reports/together', component: lazy(() => import('../insight/together.tsx')), permissions: ['reports.capacity'], nav: nav('insight.together', Combine, 8) },
  { path: 'reports/retention', component: lazy(() => import('../insight/retention.tsx')), permissions: ['reports.capacity'], nav: nav('insight.retention', UserRoundCheck, 9) },
  { path: 'reports/margin', component: lazy(() => import('../insight/margin.tsx')), permissions: ['reports.margin'], nav: nav('insight.margin', Percent, 10) },
  {
    path: 'reports/custom',
    component: lazy(() => import('../insight/custom.tsx')),
    permissions: ['reports.sales', 'reports.capacity', 'stock.manage'],
    nav: nav('insight.custom', TableProperties, 11),
  },
  {
    path: 'privacy',
    component: lazy(() => import('../insight/privacy.tsx')),
    permissions: ['privacy.manage'],
    nav: { group: 'clients', label: 'privacy.desk', icon: ShieldCheck, order: 5 },
  },
];
