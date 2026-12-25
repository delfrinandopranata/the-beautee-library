import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '@/components/chrome';
import { Empty, Loaded } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import type { Profile } from './parts.tsx';
import { PortfolioSection } from './portfolio.tsx';
import { OwnProfileForm } from './profile-form.tsx';

export default function OwnProfile() {
  const { t } = useI18n();
  const branch = useBranch();
  const query = useQuery({ queryKey: ['my-profile', branch.id], queryFn: () => get<{ profile: Profile | null }>(`/v1/branches/${branch.id}/my-profile`) });
  return (
    <>
      <PageHeader title={t('people.own_profile')} description={t('people.own_profile_hint')} />
      <Loaded query={query}>
        {({ profile }) =>
          profile ? (
            <>
              <OwnProfileForm key={profile.version} profile={profile} />
              <div className="mt-10 max-w-2xl">
                <PortfolioSection staffId={profile.id} shown={profile.profileState === 'published'} />
              </div>
            </>
          ) : (
            <Empty title={t('people.not_on_list')}>{t('error.not_on_team_list')}</Empty>
          )
        }
      </Loaded>
    </>
  );
}
