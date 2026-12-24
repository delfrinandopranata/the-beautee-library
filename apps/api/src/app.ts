import { Hono } from 'hono';
import { newId } from './core/crypto.ts';
import { ApiError } from './core/errors.ts';
import { type App, failure } from './core/router.ts';
import { careArea } from './modules/areas/care.ts';
import { deskArea } from './modules/areas/desk.ts';
import { financeArea } from './modules/areas/finance.ts';
import { insightArea } from './modules/areas/insight.ts';
import { operationsArea } from './modules/areas/operations.ts';
import { authRoutes } from './modules/auth.ts';
import { bookingRoutes } from './modules/booking.ts';
import { branchRoutes } from './modules/branches.ts';
import { catalogRoutes } from './modules/catalog.ts';
import { launchRoutes } from './modules/launch.ts';
import { pageRoutes } from './modules/pages.ts';
import { systemRoutes } from './modules/system.ts';
import { teamRoutes } from './modules/team.ts';

export function buildApp(): App {
  const app: App = new Hono();
  systemRoutes(app);
  pageRoutes(app);
  authRoutes(app);
  branchRoutes(app);
  launchRoutes(app);
  catalogRoutes(app);
  teamRoutes(app);
  bookingRoutes(app);
  deskArea(app);
  careArea(app);
  financeArea(app);
  operationsArea(app);
  insightArea(app);
  app.all('/v1/*', () => failure(new ApiError(404, 'not_found'), newId('req')));
  return app;
}
