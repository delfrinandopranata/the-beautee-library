import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Failed, Note, TabPanel, Tabs } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { Campaigns } from './campaigns.tsx';
import { useOutlet } from './data.ts';
import { FollowUps } from './follow-ups.tsx';
import { Promotions } from './promotions.tsx';
import { Rewards } from './rewards.tsx';

const TABS = ['campaigns', 'codes', 'followups', 'rewards'] as const;

export interface OutreachRule {
  kind: 'checkin' | 'rebooking' | 'missed_visit' | 'birthday';
  enabled: boolean;
  days: number;
  messageId: string;
  messageEn: string;
}
export interface OutreachSettings {
  version: number;
  quietFrom: number;
  quietTo: number;
  gapDays: number;
  referral: { reward: number; minSale: number; perYear: number };
  marketingOn: boolean;
  storedValueOn: boolean;
  /** What each rule brought in the last `resultDays` days. A rule that sent nothing is not listed. */
  results: { kind: OutreachRule['kind']; sent: number; booked: number }[];
  resultDays: number;
  attributionDays: number;
  rules: OutreachRule[];
}
export function useOutreachSettings() {
  const { branch, at } = useOutlet();
  return useQuery({ queryKey: ['outreach-settings', branch.id], queryFn: () => get<OutreachSettings>(at('outreach/settings')) });
}

export default function MarketingPage() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((x) => x === params.get('tab')) ?? 'campaigns';
  const settings = useOutreachSettings();
  return (
    <>
      <PageHeader title={t('crm.marketing')} description={t('crm.marketing_hint')} />
      {settings.data && !settings.data.marketingOn && (
        <Note tone="attention" className="mb-6" title={t('crm.marketing_is_off')}>
          {t('crm.marketing_is_off_hint')}
        </Note>
      )}
      {!settings.data && settings.error && tab !== 'followups' && tab !== 'rewards' && (
        <Failed className="mb-6" part={t('crm.marketing_settings')} error={settings.error} onRetry={() => settings.refetch()} />
      )}
      <Tabs
        label={t('crm.marketing')}
        value={tab}
        onValue={(v) => setParams({ tab: v }, { replace: true, preventScrollReset: true })}
        tabs={TABS.map((x) => ({ value: x, label: t(`crm.tab.${x}`) }))}
      >
        <TabPanel value="campaigns">
          <Campaigns />
        </TabPanel>
        <TabPanel value="codes">
          <Promotions />
        </TabPanel>
        <TabPanel value="followups">
          <FollowUps />
        </TabPanel>
        <TabPanel value="rewards">
          <Rewards />
        </TabPanel>
      </Tabs>
    </>
  );
}
