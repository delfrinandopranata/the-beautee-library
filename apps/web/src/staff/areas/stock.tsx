import { ArrowLeftRight, ClipboardList, Coins, FlaskConical, Package, ShoppingBasket, Truck } from 'lucide-react';
import { lazy } from 'react';
import type { StaffRoute } from '../routes.tsx';

const nav = (label: `stock.${'title' | 'purchases' | 'transfers' | 'counts' | 'recipes' | 'value' | 'by_supplier'}`, icon: typeof Package, order: number): StaffRoute['nav'] => ({
  group: 'stock',
  label,
  icon,
  order,
});

export const stockRoutes: StaffRoute[] = [
  { path: 'stock', component: lazy(() => import('../stock/products.tsx')), permissions: ['stock.read'], nav: nav('stock.title', Package, 1) },
  { path: 'stock/labels', component: lazy(() => import('../stock/labels.tsx')), permissions: ['stock.read'] },
  { path: 'stock-value', component: lazy(() => import('../stock/value.tsx')), permissions: ['stock.manage'], nav: nav('stock.value', Coins, 6) },
  { path: 'stock/:productId', component: lazy(() => import('../stock/product.tsx')), permissions: ['stock.read'] },
  { path: 'purchases', component: lazy(() => import('../stock/purchases.tsx')), permissions: ['stock.manage'], nav: nav('stock.purchases', ShoppingBasket, 2) },
  { path: 'purchases/:orderId', component: lazy(() => import('../stock/order.tsx')), permissions: ['stock.manage'] },
  { path: 'transfers', component: lazy(() => import('../stock/transfers.tsx')), permissions: ['stock.manage'], nav: nav('stock.transfers', ArrowLeftRight, 3) },
  { path: 'counts', component: lazy(() => import('../stock/counts.tsx')), permissions: ['stock.manage'], nav: nav('stock.counts', ClipboardList, 4) },
  { path: 'recipes', component: lazy(() => import('../stock/recipes.tsx')), permissions: ['stock.manage'], nav: nav('stock.recipes', FlaskConical, 5) },
  { path: 'supplier-report', component: lazy(() => import('../stock/suppliers.tsx')), permissions: ['stock.manage'], nav: nav('stock.by_supplier', Truck, 7) },
  { path: 'usage/:visitId', component: lazy(() => import('../stock/usage.tsx')), permissions: ['stages.work', 'stock.manage'] },
];
