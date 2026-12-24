import { Banknote, HandCoins, PiggyBank, ReceiptText, RotateCcw } from 'lucide-react';
import { lazy } from 'react';
import type { StaffRoute } from '../routes.tsx';

const receipt = lazy(() => import('../till/receipt.tsx'));

export const tillRoutes: StaffRoute[] = [
  {
    path: 'till',
    component: lazy(() => import('../till/home.tsx')),
    permissions: ['pos.sell', 'ledger.read'],
    // Between arrivals and the waiting list, so a phone keeps it in the bottom bar.
    nav: { group: 'day', label: 'pos.title', icon: ReceiptText, order: 2.5 },
  },
  { path: 'till/:saleId', component: lazy(() => import('../till/sale.tsx')), permissions: ['pos.sell', 'ledger.read'] },
  { path: 'till/:saleId/receipt', component: receipt, permissions: ['pos.sell', 'ledger.read'] },
  {
    path: 'deposits',
    component: lazy(() => import('../till/deposits.tsx')),
    permissions: ['tenders.verify', 'ledger.read'],
    nav: { group: 'money', label: 'pos.deposits', icon: PiggyBank, order: 2 },
  },
  { path: 'drawer', component: lazy(() => import('../till/drawer.tsx')), permissions: ['drawer.operate'], nav: { group: 'money', label: 'pos.drawer', icon: Banknote, order: 3 } },
  { path: 'drawer/:drawerId', component: lazy(() => import('../till/shift-report.tsx')), permissions: ['drawer.operate'] },
  {
    path: 'refunds',
    component: lazy(() => import('../till/refunds.tsx')),
    permissions: ['pos.sell', 'ledger.read'],
    nav: { group: 'money', label: 'pos.refunds', icon: RotateCcw, order: 4 },
  },
  {
    path: 'prepaid',
    component: lazy(() => import('../finance/prepaid.tsx')),
    permissions: ['pos.sell', 'plans.manage', 'ledger.read'],
    nav: { group: 'money', label: 'fin.prepaid', icon: HandCoins, order: 5 },
  },
];
