import { sql } from '../../core/db.ts';
import { onEvent } from '../../core/jobs.ts';
import type { App } from '../../core/router.ts';
import { caseRoutes } from '../care/cases.ts';
import { changeRoutes } from '../care/changes.ts';
import { clientSideRoutes } from '../care/client-side.ts';
import { dayRoutes } from '../care/day.ts';
import { formRoutes } from '../care/forms.ts';
import { historyRoutes } from '../care/history.ts';
import { intakeRoutes } from '../care/intake.ts';
import { lockRoutes } from '../care/lock.ts';
import { monthRoutes } from '../care/month.ts';
import { overrunRoutes } from '../care/overruns.ts';
import { photoRoutes } from '../care/photos.ts';
import { portfolioRoutes } from '../care/portfolio.ts';
import '../care/prerequisites.ts';
import { resetRoutes } from '../care/resets.ts';
import { stageRoutes } from '../care/stages.ts';
import { notice } from '../notices.ts';

/** The treatment room: forms, permissions, work on a visit, private records, clean-up and complaints. */
export function careArea(app: App): void {
  formRoutes(app);
  intakeRoutes(app);
  clientSideRoutes(app);
  dayRoutes(app);
  monthRoutes(app);
  stageRoutes(app);
  overrunRoutes(app);
  changeRoutes(app);
  historyRoutes(app);
  photoRoutes(app);
  portfolioRoutes(app);
  resetRoutes(app);
  caseRoutes(app);
  lockRoutes(app);
}

/** Tell the client that aftercare is ready, only when a delivered service has any. */
onEvent('visit.completed', async (ctx, event) => {
  const v = await ctx.db.one<{ id: string; branch_id: string; client_id: string | null; code: string }>(sql`
    SELECT v.id, v.branch_id, v.client_id, v.code FROM visits v WHERE v.id = ${event.payload.visitId ?? null} AND v.state = 'completed'
      AND EXISTS (SELECT 1 FROM visit_items i JOIN service_versions s ON s.id = i.service_version_id WHERE i.visit_id = v.id AND (s.aftercare_id <> '' OR s.aftercare_en <> ''))`);
  if (!v?.client_id) return { suppress: 'no_aftercare' };
  return {
    write: [
      notice(
        ctx,
        { audience: 'client', clientId: v.client_id },
        { kind: 'aftercare_ready', key: `aftercare:${v.id}`, branchId: v.branch_id, visitId: v.id, params: { code: v.code } },
      ),
    ],
  };
});
