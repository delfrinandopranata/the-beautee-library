import type { App } from '../../core/router.ts';
import { accessReviewRoutes } from '../operations/access-review.ts';
import { attendanceRoutes } from '../operations/attendance.ts';
import { boardRoutes } from '../operations/board.ts';
import { dayRoutes } from '../operations/day.ts';
import { equipmentRoutes } from '../operations/equipment.ts';
import { expiryRoutes } from '../operations/expiry.ts';
import { foundRoutes } from '../operations/found.ts';
import { leaveRoutes } from '../operations/leave.ts';
import { lifecycleRoutes } from '../operations/lifecycle.ts';
import { productRoutes } from '../operations/products.ts';
import { purchaseRoutes } from '../operations/purchasing.ts';
import { recipeRoutes } from '../operations/recipes.ts';
import { rosterRoutes } from '../operations/roster.ts';
import { taskRoutes } from '../operations/tasks.ts';
import { transferRoutes } from '../operations/transfers.ts';
import { usageRoutes } from '../operations/usage.ts';
import { valueRoutes } from '../operations/value.ts';

export function operationsArea(app: App): void {
  productRoutes(app);
  valueRoutes(app);
  purchaseRoutes(app);
  transferRoutes(app);
  recipeRoutes(app);
  usageRoutes(app);
  equipmentRoutes(app);
  rosterRoutes(app);
  lifecycleRoutes(app);
  accessReviewRoutes(app);
  attendanceRoutes(app);
  leaveRoutes(app);
  dayRoutes(app);
  boardRoutes(app);
  foundRoutes(app);
  taskRoutes(app);
  expiryRoutes(app);
}
