import { BookOpenText, CalendarCheck, Landmark, Package, Percent, ReceiptText, Store, Wallet } from 'lucide-react';
import { lazy } from 'react';
import type { StaffRoute } from '../routes.tsx';

export const financeRoutes: StaffRoute[] = [
  {
    path: 'expenses',
    component: lazy(() => import('../finance/expenses.tsx')),
    permissions: ['expenses.submit', 'expenses.approve'],
    nav: { group: 'money', label: 'fin.expenses', icon: ReceiptText, order: 6 },
  },
  {
    path: 'settlements',
    component: lazy(() => import('../finance/settlements.tsx')),
    permissions: ['ledger.read'],
    nav: { group: 'money', label: 'fin.settlements', icon: Landmark, order: 7 },
  },
  {
    path: 'ledger',
    component: lazy(() => import('../finance/ledger.tsx')),
    permissions: ['ledger.read'],
    nav: { group: 'money', label: 'fin.ledger', icon: BookOpenText, order: 8 },
  },
  {
    path: 'payouts',
    component: lazy(() => import('../finance/payouts.tsx')),
    permissions: ['payouts.manage'],
    nav: { group: 'money', label: 'fin.payouts', icon: CalendarCheck, order: 9 },
  },
  { path: 'payouts/:periodId', component: lazy(() => import('../finance/payout.tsx')), permissions: ['payouts.manage'] },
  {
    path: 'commission',
    component: lazy(() => import('../finance/commission.tsx')),
    permissions: ['payouts.manage'],
    nav: { group: 'money', label: 'fin.rates_title', icon: Percent, order: 10 },
  },
  { path: 'plans', component: lazy(() => import('../finance/plans.tsx')), permissions: ['plans.manage'], nav: { group: 'money', label: 'fin.plans', icon: Package, order: 11 } },
  {
    path: 'my-earnings',
    component: lazy(() => import('../finance/my-earnings.tsx')),
    permissions: ['payouts.own'],
    nav: { group: 'team', label: 'fin.mine', icon: Wallet, order: 90 },
  },
  {
    path: 'till-settings',
    component: lazy(() => import('../finance/till-settings.tsx')),
    permissions: ['branch.manage', 'ledger.read'],
    nav: { group: 'settings', label: 'fin.till_settings', icon: Store, order: 40 },
  },
];
