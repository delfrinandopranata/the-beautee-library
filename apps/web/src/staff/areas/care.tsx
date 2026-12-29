import { ChartNoAxesColumn, FileQuestion, KeyRound, MessageSquareWarning, SprayCan, SunMedium, TimerReset } from 'lucide-react';
import { lazy } from 'react';
import type { StaffRoute } from '../routes.tsx';

const work = ['stages.work', 'stages.supervise'];

export const careRoutes: StaffRoute[] = [
  { path: 'my-day', component: lazy(() => import('../care/my-day.tsx')), permissions: ['visits.own'], nav: { group: 'day', label: 'care.nav.my_day', icon: SunMedium, order: 5 } },
  {
    path: 'my-month',
    component: lazy(() => import('../care/my-month.tsx')),
    permissions: ['visits.own'],
    nav: { group: 'team', label: 'care.month.title', icon: ChartNoAxesColumn, order: 85 },
  },
  {
    path: 'delays',
    component: lazy(() => import('../care/delays.tsx')),
    permissions: ['visits.read'],
    nav: { group: 'day', label: 'care.nav.delays', icon: TimerReset, order: 50 },
  },
  { path: 'resets', component: lazy(() => import('../care/resets.tsx')), permissions: ['resets.work'], nav: { group: 'day', label: 'care.nav.resets', icon: SprayCan, order: 60 } },
  { path: 'care/:visitId', component: lazy(() => import('../care/work.tsx')), permissions: work },
  { path: 'care/:visitId/client', component: lazy(() => import('../care/client-mode.tsx')), permissions: ['visits.write', 'stages.work'] },
  { path: 'care/clients/:clientId', component: lazy(() => import('../care/records.tsx')), permissions: ['care.read', 'care.grant', 'clients.read'] },
  {
    path: 'cases',
    component: lazy(() => import('../care/cases.tsx')),
    permissions: ['cases.open'],
    nav: { group: 'clients', label: 'care.nav.cases', icon: MessageSquareWarning, order: 60 },
  },
  { path: 'cases/:caseId', component: lazy(() => import('../care/case.tsx')), permissions: ['cases.manage'] },
  {
    path: 'record-access',
    component: lazy(() => import('../care/grants.tsx')),
    permissions: ['care.read', 'care.grant', 'clients.read'],
    nav: { group: 'clients', label: 'care.nav.grants', icon: KeyRound, order: 70 },
  },
  {
    path: 'forms',
    component: lazy(() => import('../care/forms.tsx')),
    permissions: ['forms.manage'],
    nav: { group: 'settings', label: 'care.nav.forms', icon: FileQuestion, order: 40 },
  },
  { path: 'forms/:formKey', component: lazy(() => import('../care/form-editor.tsx')), permissions: ['forms.manage'] },
];
