import type { App } from '../../core/router.ts';
import { bookRoutes } from '../finance/books.ts';
import { depositRoutes } from '../finance/deposits.ts';
import { drawerRoutes } from '../finance/drawer.ts';
import { financeEvents } from '../finance/events.ts';
import { expenseRoutes } from '../finance/expenses.ts';
import { payoutRoutes } from '../finance/payouts.ts';
import { planRoutes } from '../finance/plans.ts';
import { prepaidRoutes } from '../finance/prepaid.ts';
import { providerRoutes } from '../finance/provider.ts';
import { receiptRoutes } from '../finance/receipt.ts';
import { refundRoutes } from '../finance/refunds.ts';
import { saleRoutes } from '../finance/sales.ts';
import { financeSettingRoutes } from '../finance/settings.ts';
import { settlementRoutes } from '../finance/settlements.ts';
import { tenderRoutes } from '../finance/tenders.ts';

export function financeArea(app: App): void {
  saleRoutes(app);
  tenderRoutes(app);
  providerRoutes(app);
  refundRoutes(app);
  depositRoutes(app);
  receiptRoutes(app);
  drawerRoutes(app);
  bookRoutes(app);
  settlementRoutes(app);
  payoutRoutes(app);
  planRoutes(app);
  prepaidRoutes(app);
  expenseRoutes(app);
  financeSettingRoutes(app);
  financeEvents();
}
