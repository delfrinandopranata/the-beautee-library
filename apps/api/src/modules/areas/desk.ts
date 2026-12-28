import type { App } from '../../core/router.ts';
import { accountRoutes } from '../accounts.ts';
import { alertRoutes } from '../alerts.ts';
import { frontDeskRoutes } from '../frontdesk.ts';
import { inboxRoutes } from '../inbox.ts';
import { partyRoutes } from '../parties.ts';
import { preferenceRoutes } from '../preferences.ts';
import { queueRoutes } from '../queue.ts';
import { reminderRoutes } from '../reminders.ts';
import { seriesRoutes } from '../series.ts';
import { waitlistRoutes } from '../waitlist.ts';

/** Reception and client accounts. Importing the modules also registers their event handlers and jobs. */
export function deskArea(app: App): void {
  frontDeskRoutes(app);
  queueRoutes(app);
  waitlistRoutes(app);
  seriesRoutes(app);
  partyRoutes(app);
  accountRoutes(app);
  preferenceRoutes(app);
  inboxRoutes(app);
  alertRoutes(app);
  reminderRoutes(app);
}
