import { useQuery } from '@tanstack/react-query';
import { addDays } from '@tbl/domain';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { LoadedPage, Missing } from '@/components/page';
import { Badge, Button, Choices, Confirm, Facts, Field, Input, Note, Sheet, Switch } from '@/components/ui';
import { type MessageKey, useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { BackLink, List, Row, Section, useToday } from '../stock/parts.tsx';
import { RecordAbsence } from './absence.tsx';
import { InviteForm } from './invite-form.tsx';
import { type Affected, AffectedVisits, type Person, type Rule, type Skill, type Team, useHours, WEEK } from './parts.tsx';
import { PortfolioSection } from './portfolio.tsx';
import { ProfileForm } from './profile-form.tsx';
import { SkillsForm } from './skills-form.tsx';
import { teamQuery } from './team.tsx';
import { WeekForm } from './week-form.tsx';

export default function PersonPage() {
  const { staffId = '' } = useParams();
  const { t } = useI18n();
  const branch = useBranch();
  const query = useQuery(teamQuery(branch.id));
  return (
    <LoadedPage query={query} title={t('people.title')} back={<BackLink to="/team/people">{t('people.title')}</BackLink>}>
      {(team) => {
        const p = team.people.find((x) => x.id === staffId);
        return p ? (
          <View p={p} team={team} />
        ) : (
          <Missing title={t('people.not_here')} back={<BackLink to="/team/people">{t('people.title')}</BackLink>}>
            {t('people.not_here_hint')}
          </Missing>
        );
      }}
    </LoadedPage>
  );
}

type Open = 'profile' | 'invite' | 'skills' | 'week' | 'leaving' | 'staying' | 'outlets' | 'absence' | null;

function View({ p, team }: { p: Person; team: Team }) {
  const { t, pick, localDate } = useI18n();
  const { can, session } = useSession();
  const branch = useBranch();
  const [open, setOpen] = useState<Open>(null);
  const [affected, setAffected] = useState<Affected[]>([]);
  const manage = can('staff.manage');
  const staying = useAction<{ returned: boolean }>({ refresh: [['team', branch.id], ['roster']], onDone: () => setOpen(null) });
  const close = () => setOpen(null);
  const done = (visits: Affected[]) => {
    setOpen(null);
    setAffected(visits);
  };
  const mine = team.skills.filter((s) => s.staffId === p.id);
  const outlets = (session?.branches ?? []).filter((b) => p.outlets.includes(b.id)).map((b) => b.name);
  const ended = p.status === 'ended';
  const me = session?.user?.kind === 'staff' && session.user.staffId === p.id;
  return (
    <>
      <PageHeader
        back={<BackLink to="/team/people">{t('people.title')}</BackLink>}
        title={p.name}
        description={pick(p.title)}
        actions={
          manage &&
          !ended && (
            <Button variant="outline" onClick={() => setOpen('profile')}>
              {t('people.edit_profile')}
            </Button>
          )
        }
      />
      <AffectedVisits visits={affected} onClose={() => setAffected([])} />
      {(ended || p.lastDay) && (
        <Note
          tone="attention"
          className="mb-6"
          title={ended ? t('people.has_left') : t('people.leaves_on', { date: localDate(p.lastDay ?? '', 'full') })}
          action={
            manage && (
              <Button variant="outline" onClick={() => setOpen('staying')}>
                {ended ? t('people.welcome_back') : t('people.is_staying')}
              </Button>
            )
          }
        >
          {ended ? t('people.has_left_hint') : t('people.leaves_hint')}
        </Note>
      )}
      <div className="grid gap-x-10 lg:grid-cols-2">
        <Section
          title={t('people.skills')}
          hint={t('people.skills_hint')}
          action={
            manage &&
            !ended && (
              <Button variant="outline" onClick={() => setOpen('skills')}>
                {t('people.edit_skills')}
              </Button>
            )
          }
        >
          <Skills skills={mine} team={team} />
        </Section>
        <Section
          title={t('people.week')}
          hint={t('people.week_hint')}
          action={
            !ended && (
              <div className="flex flex-wrap gap-2">
                {can('time.manage') && !me && (
                  <Button variant="outline" onClick={() => setOpen('absence')}>
                    {t('people.record_absence')}
                  </Button>
                )}
                {can('roster.manage') && (
                  <Button variant="outline" onClick={() => setOpen('week')}>
                    {t('people.edit_week')}
                  </Button>
                )}
              </div>
            )
          }
        >
          <Week rules={team.rules.filter((r) => r.staffId === p.id)} />
        </Section>
        <Section title={t('people.account')}>
          <Facts
            items={[
              { key: 'login', label: t('people.signs_in_with'), value: p.handle ?? t(p.linked ? 'people.account_hidden' : 'people.no_account') },
              { key: 'outlets', label: t('people.works_in'), value: outlets.join(', ') || t('common.none') },
              { key: 'public', label: t('people.public_profile'), value: t(p.profileState === 'published' ? 'people.shown' : 'people.hidden') },
            ]}
          />
          {manage && !ended && (
            <div className="mt-4 flex flex-wrap gap-2">
              {!p.linked && <Button onClick={() => setOpen('invite')}>{t('people.invite')}</Button>}
              {(session?.branches.length ?? 0) > 1 && (
                <Button variant="outline" onClick={() => setOpen('outlets')}>
                  {t('people.choose_outlets')}
                </Button>
              )}
              {can('access.manage') && p.linked && (
                <Button variant="outline" asChild>
                  <Link to="/team/access">{t('people.roles_and_access')}</Link>
                </Button>
              )}
            </div>
          )}
        </Section>
        {manage && !ended && <PortfolioSection staffId={p.id} shown={p.profileState === 'published'} />}
        {manage && !ended && (
          <Section title={t('people.leaving')} hint={t('people.leaving_hint')}>
            <Button variant="outline" onClick={() => setOpen('leaving')}>
              {p.lastDay ? t('people.change_last_day') : t('people.set_last_day')}
            </Button>
          </Section>
        )}
      </div>
      {open === 'profile' && <ProfileForm profile={p} onClose={close} />}
      {open === 'invite' && <InviteForm person={p} start={{ role: 'practitioner', branchId: branch.id }} onClose={close} />}
      {open === 'skills' && <SkillsForm person={p} team={team} onClose={close} />}
      {open === 'week' && <WeekForm person={p} rules={team.rules.filter((r) => r.staffId === p.id)} onClose={close} onDone={done} />}
      {open === 'absence' && <RecordAbsence people={[p]} onClose={close} onDone={done} />}
      {open === 'leaving' && <Leaving p={p} onClose={close} onDone={done} />}
      {open === 'outlets' && <Outlets p={p} onClose={close} onAffected={setAffected} />}
      <Confirm
        open={open === 'staying'}
        onOpenChange={close}
        destructive={false}
        title={ended ? t('people.welcome_back') : t('people.is_staying')}
        body={ended ? t('people.welcome_back_hint') : t('people.is_staying_hint')}
        action={ended ? t('people.welcome_back') : t('people.is_staying')}
        busy={staying.busy}
        onConfirm={() => staying.run({ path: `/v1/branches/${branch.id}/team/${p.id}/staying` })}
      />
    </>
  );
}

function Skills({ skills, team }: { skills: Skill[]; team: Team }) {
  const { t, pick, localDate } = useI18n();
  const today = useToday();
  if (skills.length === 0) return <p className="text-muted-foreground">{t('people.no_skills_hint')}</p>;
  return (
    <List label={t('people.skills')}>
      {skills.map((s) => {
        const name = team.services.find((x) => x.id === s.serviceId)?.name;
        return (
          <Row
            key={s.id}
            title={name ? pick(name) : t('people.service_gone')}
            detail={
              <>
                {s.validTo ? t('people.valid_until', { date: localDate(s.validTo) }) : null}
                {s.evidence && <span className="block">{s.evidence}</span>}
              </>
            }
            end={
              s.validTo && s.validTo < today ? (
                <Badge tone="destructive">{t('people.skill_expired')}</Badge>
              ) : s.validFrom > today ? (
                <Badge>{t('people.skill_from', { date: localDate(s.validFrom, 'short') })}</Badge>
              ) : s.validTo && s.validTo <= addDays(today, 30) ? (
                <Badge tone="attention">{t('people.skill_soon')}</Badge>
              ) : null
            }
          />
        );
      })}
    </List>
  );
}

function Week({ rules }: { rules: Rule[] }) {
  const { t, localDate } = useI18n();
  const { span } = useHours();
  const today = useToday();
  const now = rules.filter((r) => r.validFrom <= today && (r.validTo === null || r.validTo >= today));
  const later = [...new Set(rules.filter((r) => r.validFrom > today).map((r) => r.validFrom))].sort()[0];
  const shown = now.length ? now : rules.filter((r) => r.validFrom === later);
  if (shown.length === 0) return <p className="text-muted-foreground">{t('people.no_week')}</p>;
  // Days in a row with the same hours share one line, like the opening hours on the site.
  const lines: { days: number[]; rules: Rule[]; same: string }[] = [];
  for (const d of WEEK) {
    const day = shown.filter((r) => r.weekday === d).sort((a, b) => a.starts - b.starts);
    const same = day.map((r) => `${r.kind} ${r.starts} ${r.ends}`).join();
    const last = lines.at(-1);
    if (last?.same === same) last.days.push(d);
    else lines.push({ days: [d], rules: day, same });
  }
  const named = (days: number[]) =>
    days.length === 7
      ? t('people.every_day')
      : [days[0], days.length > 1 && days.at(-1)]
          .filter((d) => typeof d === 'number')
          .map((d) => t(`people.day.${d}` as MessageKey))
          .join('–');
  return (
    <>
      {now.length === 0 && later && <p className="mb-2 font-bold">{t('people.week_from', { date: localDate(later, 'full') })}</p>}
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
        {lines.map((l) => (
          <div key={l.days[0]} className="contents">
            <dt className="text-muted-foreground">{named(l.days)}</dt>
            <dd className="tabular">
              {l.rules.length === 0
                ? t('people.day_off')
                : l.rules.map((r) => (
                    <span key={r.id} className={r.kind === 'work' ? 'block font-bold' : 'block text-sm text-muted-foreground'}>
                      {r.kind === 'work' ? span(r) : t(`people.span.${r.kind}`, { span: span(r) })}
                    </span>
                  ))}
            </dd>
          </div>
        ))}
      </dl>
      {now.length > 0 && later && <p className="mt-3 text-muted-foreground">{t('people.week_changes', { date: localDate(later, 'full') })}</p>}
    </>
  );
}

function Leaving({ p, onClose, onDone }: { p: Person; onClose(): void; onDone(v: Affected[]): void }) {
  const { t } = useI18n();
  const branch = useBranch();
  const today = useToday();
  const [when, setWhen] = useState<'later' | 'now'>('later');
  const [lastDay, setLastDay] = useState(p.lastDay ?? today);
  const [sure, setSure] = useState(false);
  const save = useAction<{ affected: Affected[] }>({ refresh: [['team', branch.id], ['roster'], ['reassign'], ['access']], onDone: (r) => onDone(r.affected) });
  const run = () => save.run({ path: `/v1/branches/${branch.id}/team/${p.id}/leaving`, body: { lastDay: when === 'now' ? today : lastDay, now: when === 'now' } });
  return (
    <>
      <Sheet
        open
        onOpenChange={onClose}
        title={t('people.leaving_of', { name: p.name })}
        description={t('people.leaving_what')}
        footer={
          <Button
            variant={when === 'now' ? 'destructive' : 'default'}
            busy={save.busy}
            disabled={when === 'later' && !lastDay}
            onClick={() => (when === 'now' ? setSure(true) : run())}
          >
            {when === 'now' ? t('people.end_now') : t('people.save_last_day')}
          </Button>
        }
      >
        <div className="grid gap-5">
          <Choices<'later' | 'now'>
            label={t('people.leaving')}
            value={when}
            onValue={setWhen}
            options={[
              { value: 'later', label: t('people.leave_later'), hint: t('people.leave_later_hint') },
              { value: 'now', label: t('people.end_now'), hint: t('people.end_now_hint') },
            ]}
          />
          {when === 'later' && (
            <Field label={t('people.last_day')}>
              <Input type="date" min={today} value={lastDay} onChange={(e) => setLastDay(e.target.value)} />
            </Field>
          )}
        </div>
      </Sheet>
      <Confirm
        open={sure}
        onOpenChange={setSure}
        title={t('people.end_now')}
        body={t('people.end_now_sure', { name: p.name })}
        action={t('people.end_now')}
        busy={save.busy}
        onConfirm={run}
      />
    </>
  );
}

function Outlets({ p, onClose, onAffected }: { p: Person; onClose(): void; onAffected(v: Affected[]): void }) {
  const { t } = useI18n();
  const { session } = useSession();
  const branch = useBranch();
  const save = useAction<{ affected: Affected[] }>({ refresh: [['team', branch.id], ['roster']], onDone: (r) => onAffected(r.affected) });
  return (
    <Sheet open onOpenChange={onClose} title={t('people.choose_outlets')} description={t('people.choose_outlets_hint')}>
      {session?.branches
        .filter((b) => b.permissions.includes('staff.manage'))
        .map((b) => (
          <Switch
            key={b.id}
            label={b.name}
            disabled={save.busy}
            checked={p.outlets.includes(b.id)}
            onCheckedChange={(active) => save.run({ path: `/v1/branches/${b.id}/team/${p.id}/assign`, body: { active } })}
          />
        ))}
    </Sheet>
  );
}
