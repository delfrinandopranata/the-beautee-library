import {
  ArrowRightLeft,
  CalendarClock,
  CalendarDays,
  ClipboardCheck,
  Clock,
  KeyRound,
  ListTodo,
  type LucideIcon,
  Megaphone,
  SquareUser,
  Timer,
  UserRound,
  Wrench,
} from 'lucide-react';
import { lazy } from 'react';
import type { MessageKey } from '@/lib/i18n';
import type { StaffRoute } from '../routes.tsx';

const nav = (label: MessageKey, icon: LucideIcon, order: number): StaffRoute['nav'] => ({ group: 'team', label, icon, order });
const Day = lazy(() => import('../people/day.tsx'));

export const peopleRoutes: StaffRoute[] = [
  { path: 'open-close', component: Day, permissions: ['day.run'], nav: { group: 'day', label: 'ops.day', icon: ClipboardCheck, order: 90 } },
  { path: 'open-close/:date', component: Day, permissions: ['day.run'] },
  { path: 'time', component: lazy(() => import('../people/my-time.tsx')), permissions: ['time.own'], nav: nav('people.my_time', Clock, 1) },
  { path: 'tasks', component: lazy(() => import('../people/tasks.tsx')), permissions: ['branch.read'], nav: { group: 'day', label: 'people.tasks', icon: ListTodo, order: 85 } },
  { path: 'board', component: lazy(() => import('../people/board.tsx')), permissions: ['branch.read'], nav: nav('people.board', Megaphone, 0) },
  { path: 'people', component: lazy(() => import('../people/team.tsx')), permissions: ['staff.read'], nav: nav('people.title', UserRound, 2) },
  { path: 'people/:staffId', component: lazy(() => import('../people/person.tsx')), permissions: ['staff.read'] },
  { path: 'roster', component: lazy(() => import('../people/roster.tsx')), permissions: ['staff.read'], nav: nav('people.roster', CalendarDays, 3) },
  { path: 'attendance', component: lazy(() => import('../people/attendance.tsx')), permissions: ['time.manage'], nav: nav('people.attendance', Timer, 4) },
  { path: 'reassign', component: lazy(() => import('../people/reassign.tsx')), permissions: ['visits.write'], nav: nav('people.reassign', ArrowRightLeft, 5) },
  {
    path: 'equipment',
    component: lazy(() => import('../people/equipment.tsx')),
    permissions: ['equipment.manage', 'resets.work'],
    nav: nav('ops.equipment', Wrench, 6),
  },
  { path: 'equipment/:unitId', component: lazy(() => import('../people/unit.tsx')), permissions: ['equipment.manage', 'resets.work'] },
  { path: 'expiry-dates', component: lazy(() => import('../people/expiry.tsx')), permissions: ['branch.manage'], nav: nav('people.expiry', CalendarClock, 6.5) },
  { path: 'access', component: lazy(() => import('../people/access.tsx')), permissions: ['access.manage'], nav: nav('people.access', KeyRound, 7) },
  { path: 'profile', component: lazy(() => import('../people/own-profile.tsx')), permissions: ['profile.own'], nav: nav('people.own_profile', SquareUser, 8) },
  { path: 'security', component: lazy(() => import('../people/security.tsx')), permissions: ['branch.read'] },
];
