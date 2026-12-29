import { CalendarDays, ListOrdered, MessageSquareText, Umbrella, UserCheck } from 'lucide-react';
import { lazy } from 'react';
import type { StaffRoute } from '../routes.tsx';

const READ = ['visits.read'];
const WRITE = ['visits.write'];

export const floorRoutes: StaffRoute[] = [
  { path: 'calendar', component: lazy(() => import('../floor/calendar.tsx')), permissions: READ, nav: { group: 'day', label: 'desk.calendar', icon: CalendarDays, order: 1 } },
  { path: 'calendar/new', component: lazy(() => import('../floor/book.tsx')), permissions: WRITE },
  { path: 'calendar/group', component: lazy(() => import('../floor/group.tsx')), permissions: WRITE },
  { path: 'arrivals', component: lazy(() => import('../floor/queue.tsx')), permissions: READ, nav: { group: 'day', label: 'desk.arrivals', icon: UserCheck, order: 2 } },
  { path: 'waitlist', component: lazy(() => import('../floor/waitlist.tsx')), permissions: READ, nav: { group: 'day', label: 'desk.waitlist', icon: ListOrdered, order: 3 } },
  {
    path: 'messages',
    component: lazy(() => import('../floor/handoffs.tsx')),
    permissions: WRITE,
    nav: { group: 'day', label: 'desk.messages', icon: MessageSquareText, order: 4 },
  },
  { path: 'found', component: lazy(() => import('../floor/found.tsx')), permissions: ['resets.work'], nav: { group: 'day', label: 'desk.found', icon: Umbrella, order: 70 } },
];
