import { useQuery } from '@tanstack/react-query';
import { CalendarX, EyeOff, UserX } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Empty, Failed, Loaded } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { LinkRow, List, Row, Section } from '../stock/parts.tsx';
import { FindName, useFind } from './find-name.tsx';
import type { Person, Team } from './parts.tsx';
import { ProfileForm } from './profile-form.tsx';

export const teamQuery = (branchId: string) => ({ queryKey: ['team', branchId], queryFn: () => get<Team>(`/v1/branches/${branchId}/team`) });

export default function TeamPage() {
  const { t } = useI18n();
  const { can } = useSession();
  const branch = useBranch();
  const go = useNavigate();
  const [adding, setAdding] = useState(false);
  const query = useQuery(teamQuery(branch.id));
  const manage = can('staff.manage');
  const find = useFind('team');
  return (
    <>
      <PageHeader title={t('people.title')} description={t('people.lead')} actions={manage && <Button onClick={() => setAdding(true)}>{t('people.add')}</Button>} />
      <Loaded query={query}>
        {(d) => {
          const here = d.people.filter((p) => p.status === 'active');
          const shown = here.filter((p) => find.fits(p.name));
          const left = d.people.filter((p) => p.status === 'ended');
          return (
            <>
              {here.length === 0 ? (
                <div className="mb-8">
                  <Empty title={t('people.empty')}>{t('people.empty_hint')}</Empty>
                </div>
              ) : (
                <div className="mb-8">
                  <FindName find={find} among={here.length} shown={shown.length} />
                  <List label={t('people.title')} className="empty:hidden">
                    {shown.map((p) => (
                      <PersonRow key={p.id} p={p} team={d} />
                    ))}
                  </List>
                </div>
              )}
              {manage && <Accounts />}
              {left.length > 0 && (
                <Section title={t('people.left')} hint={t('people.left_hint')}>
                  <List>
                    {left.map((p) => (
                      <PersonRow key={p.id} p={p} team={d} />
                    ))}
                  </List>
                </Section>
              )}
            </>
          );
        }}
      </Loaded>
      {adding && <ProfileForm onClose={() => setAdding(false)} onSaved={(id) => go(`/team/people/${id}`)} />}
    </>
  );
}

function PersonRow({ p, team }: { p: Person; team: Team }) {
  const { t, pick, localDate } = useI18n();
  const skills = team.skills.filter((s) => s.staffId === p.id).length;
  return (
    <LinkRow
      to={`/team/people/${p.id}`}
      title={p.name}
      detail={[pick(p.title), skills ? t('people.can_do', { n: skills }) : t('people.no_skills')].filter(Boolean).join(', ')}
      end={
        p.status === 'ended' ? (
          p.lastDay && <Badge>{t('people.last_day_was', { date: localDate(p.lastDay, 'short') })}</Badge>
        ) : (
          <>
            {p.lastDay && (
              <Badge tone="attention" icon={CalendarX}>
                {t('people.leaves_on', { date: localDate(p.lastDay, 'short') })}
              </Badge>
            )}
            {!p.active && <Badge>{t('people.paused')}</Badge>}
            {!p.linked && (
              <Badge tone="attention" icon={UserX}>
                {t('people.no_account')}
              </Badge>
            )}
            {p.profileState === 'draft' && skills > 0 && <Badge icon={EyeOff}>{t('people.hidden')}</Badge>}
          </>
        )
      }
    />
  );
}

/** Reception, stock and finance accounts start without a place on the team list. */
function Accounts() {
  const { t } = useI18n();
  const branch = useBranch();
  const query = useQuery({
    queryKey: ['team', branch.id, 'accounts'],
    queryFn: () => get<{ accounts: { id: string; name: string }[] }>(`/v1/branches/${branch.id}/team-accounts`),
  });
  const add = useAction({ refresh: [['team', branch.id]] });
  if (!query.data && query.error) return <Failed className="mb-8" part={t('people.accounts_unlisted')} error={query.error} onRetry={() => query.refetch()} />;
  if (!query.data?.accounts.length) return null;
  return (
    <Section title={t('people.not_listed')} hint={t('people.not_listed_hint')}>
      <List>
        {query.data.accounts.map((a) => (
          <Row
            key={a.id}
            title={a.name}
            end={
              <Button
                variant="outline"
                busy={add.busy}
                aria-label={`${t('people.put_on_list')}: ${a.name}`}
                onClick={() => add.run({ path: `/v1/branches/${branch.id}/team-accounts/${a.id}` })}
              >
                {t('people.put_on_list')}
              </Button>
            }
          />
        ))}
      </List>
    </Section>
  );
}
