import type { App } from '../../core/router.ts';
import { campaignRoutes } from '../crm/campaigns.ts';
import { clientRoutes } from '../crm/clients.ts';
import { duplicateRoutes } from '../crm/duplicates.ts';
import { loyaltyRoutes } from '../crm/loyalty.ts';
import { outreachRoutes } from '../crm/outreach.ts';
import { promotionRoutes } from '../crm/promotions.ts';
import { referralRoutes } from '../crm/referrals.ts';
import { reviewRoutes } from '../crm/reviews.ts';
import { attentionRoutes } from '../insight/attention.ts';
import { capacityRoutes } from '../insight/capacity.ts';
import { customRoutes } from '../insight/custom.ts';
import '../insight/day-end.ts';
import { marginRoutes } from '../insight/margin.ts';
import { monthRoutes } from '../insight/months.ts';
import { outletReportRoutes } from '../insight/outlets.ts';
import { overviewRoutes } from '../insight/overview.ts';
import { recordRoutes } from '../insight/records.ts';
import { retentionRoutes } from '../insight/retention.ts';
import { targetRoutes } from '../insight/target.ts';
import { privacyCenterRoutes } from '../privacy/center.ts';
import { privacyDeskRoutes } from '../privacy/desk.ts';
import { retentionRuleRoutes } from '../privacy/retention.ts';

/** Client relations, reports and privacy. */
export function insightArea(app: App): void {
  clientRoutes(app);
  duplicateRoutes(app);
  loyaltyRoutes(app);
  promotionRoutes(app);
  campaignRoutes(app);
  outreachRoutes(app);
  reviewRoutes(app);
  referralRoutes(app);
  overviewRoutes(app);
  targetRoutes(app);
  monthRoutes(app);
  outletReportRoutes(app);
  attentionRoutes(app);
  recordRoutes(app);
  capacityRoutes(app);
  retentionRoutes(app);
  marginRoutes(app);
  customRoutes(app);
  privacyCenterRoutes(app);
  privacyDeskRoutes(app);
  retentionRuleRoutes(app);
}
