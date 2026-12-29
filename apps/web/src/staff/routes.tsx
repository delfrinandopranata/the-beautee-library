import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import type { MessageKey } from '@/lib/i18n';
import { careRoutes } from './areas/care.tsx';
import { clientsRoutes } from './areas/clients.tsx';
import { financeRoutes } from './areas/finance.tsx';
import { floorRoutes } from './areas/floor.tsx';
import { insightRoutes } from './areas/insight.tsx';
import { peopleRoutes } from './areas/people.tsx';
import { settingsRoutes } from './areas/settings.tsx';
import { stockRoutes } from './areas/stock.tsx';
import { systemRoutes } from './areas/system.tsx';
import { tillRoutes } from './areas/till.tsx';

/** Navigation groups, in the order they appear. */
export const GROUPS = ['day', 'clients', 'money', 'stock', 'team', 'reports', 'settings'] as const;
export type Group = (typeof GROUPS)[number];

export interface StaffRoute {
  /** Relative to /team, for example "calendar" or "visits/:visitId". */
  path: string;
  /** Lazy component, so each role downloads only what it opens. */
  component: ComponentType;
  /** Any one of these permissions opens the page. The server checks again. */
  permissions: string[];
  /** Pages without navigation are reached from other pages. */
  /** In the navigation only for someone who may open the page at more than one outlet. */
  several?: boolean;
  nav?: { group: Group; label: MessageKey; icon: LucideIcon; order: number };
}

export const staffRoutes: StaffRoute[] = [
  ...floorRoutes,
  ...careRoutes,
  ...clientsRoutes,
  ...tillRoutes,
  ...financeRoutes,
  ...stockRoutes,
  ...peopleRoutes,
  ...insightRoutes,
  ...settingsRoutes,
  ...systemRoutes,
];
