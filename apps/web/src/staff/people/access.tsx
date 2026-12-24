import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Confirm, Loaded, Menu, MenuItem, Note, Sheet } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { List, Row, Section } from '../stock/parts.tsx';
import { InviteForm, RolePicker } from './invite-form.tsx';
import { type Grant, OneTimeLink } from './parts.tsx';
import { teamQuery } from './team.tsx';

type Lost = 'password' | 'authenticator';
interface Account {
  id: string;
  name: string;
  handle: string;
  status: 'active' | 'ended';
  staffId: string | null;
  grants: Grant[];
  sessions: number;
  seenAt: number | null;
}
interface Access {
  users: Account[];
  invites: { id: string; kind: 'staff' | 'reset'; handle: string; name: string; roles: Grant[]; expiresAt: number }[];
}
type Open = { what: 'roles' | 'sessions' | 'end'; user: Account } | { what: 'invite' } | null;

const refresh = [['access']];

export default function AccessPage() {
  const { t, date, time } = useI18n();
  const branch = useBranch();
  const [open, setOpen] = useState<Open>(null);
  const [link, setLink] = useState<{ name: string; token: string; lost: Lost } | null>(null);
  const query = useQuery({ queryKey: ['access'], queryFn: () => get<Access>('/v1/access') });
  const review = useQuery({ queryKey: ['access', 'review'], queryFn: () => get<{ unused: { id: string; name: string; seenAt: number | null }[] }>('/v1/access/review') });
  const team = useQuery(teamQuery(branch.id));
  const close = () => setOpen(null);
  const sessions = useAction({ refresh, success: 'people.signed_out', onDone: close });
  const end = useAction({ refresh, onDone: close });
  const revoke = useAction({ refresh });
  const unused = review.data?.unused ?? [];
  const user = open && 'user' in open ? open.user : null;
  return (
    <>
      <PageHeader title={t('people.access')} description={t('people.access_hint')} actions={<Button onClick={() => setOpen({ what: 'invite' })}>{t('people.invite')}</Button>} />
      {unused.length > 0 && (
        <Note tone="attention" className="mb-6" title={t('people.unused', { n: unused.length })}>
          {t('people.unused_hint', { names: unused.map((u) => u.name).join(', ') })}
        </Note>
      )}
      <Loaded query={query}>
        {(d) => {
          const active = d.users.filter((u) => u.status === 'active');
          const ended = d.users.filter((u) => u.status === 'ended');
          return (
            <>
              {d.invites.length > 0 && (
                <Section title={t('people.pending_links')} hint={t('people.pending_links_hint')}>
                  <List>
                    {d.invites.map((i) => (
                      <Row
                        key={i.id}
                        title={i.name || i.handle}
                        detail={
                          <>
                            {t(i.kind === 'reset' ? 'people.link_reset' : 'people.link_invite', { handle: i.handle })}
                            {i.roles.length > 0 && (
                              <span className="block">
                                <Roles grants={i.roles} />
                              </span>
                            )}
                            <span className="block">{t('people.link_until', { date: date(i.expiresAt, branch.timeZone), time: time(i.expiresAt, branch.timeZone) })}</span>
                          </>
                        }
                        end={
                          <Button
                            variant="outline"
                            busy={revoke.busy}
                            aria-label={t('people.cancel_link_of', { name: i.name || i.handle })}
                            onClick={() => revoke.run({ path: `/v1/access/invites/${i.id}/revoke` })}
                          >
                            {t('people.cancel_link')}
                          </Button>
                        }
                      />
                    ))}
                  </List>
                </Section>
              )}
              <Section title={t('people.accounts')}>
                <List label={t('people.accounts')}>
                  {active.map((u) => (
                    <AccountRow key={u.id} u={u} onOpen={(what) => setOpen({ what, user: u })} onLink={(token, lost) => setLink({ name: u.name, token, lost })} />
                  ))}
                </List>
              </Section>
              {ended.length > 0 && (
                <Section title={t('people.ended_accounts')} hint={t('people.ended_accounts_hint')}>
                  <List>
                    {ended.map((u) => (
                      <Row key={u.id} title={u.name} detail={u.handle} end={<Badge>{t('people.closed_account')}</Badge>} />
                    ))}
                  </List>
                </Section>
              )}
            </>
          );
        }}
      </Loaded>
      {open?.what === 'invite' && <InviteForm unlinked={(team.data?.people ?? []).filter((p) => !p.linked && p.status === 'active')} onClose={close} />}
      {open?.what === 'roles' && <RolesForm u={open.user} onClose={close} />}
      <Confirm
        open={open?.what === 'sessions'}
        onOpenChange={close}
        title={t('people.sign_out_all')}
        body={t('people.sign_out_all_hint', { name: user?.name ?? '' })}
        action={t('people.sign_out_all')}
        busy={sessions.busy}
        onConfirm={() => user && sessions.run({ path: `/v1/access/users/${user.id}/sessions/revoke` })}
      />
      <Confirm
        open={open?.what === 'end'}
        onOpenChange={close}
        title={t('people.close_account')}
        body={t('people.close_account_hint', { name: user?.name ?? '' })}
        action={t('people.close_account')}
        busy={end.busy}
        onConfirm={() => user && end.run({ path: `/v1/access/users/${user.id}/end` })}
      />
      {link && (
        <Sheet open onOpenChange={() => setLink(null)} title={t(link.lost === 'authenticator' ? 'people.authenticator_link' : 'people.reset_link')}>
          <OneTimeLink
            url={`${location.origin}/team/reset#${link.token}`}
            hint={t(link.lost === 'authenticator' ? 'people.authenticator_link_hint' : 'people.reset_link_hint', { name: link.name })}
          />
        </Sheet>
      )}
    </>
  );
}

function Roles({ grants }: { grants: Grant[] }) {
  const { t } = useI18n();
  const { session } = useSession();
  if (grants.length === 0) return <>{t('people.no_roles')}</>;
  return (
    <>
      {grants
        .map((g) =>
          g.branchId ? t('people.role_in', { role: t(`people.role.${g.role}`), outlet: session?.branches.find((b) => b.id === g.branchId)?.name ?? '' }) : t('people.role.owner'),
        )
        .join(', ')}
    </>
  );
}

function AccountRow({ u, onOpen, onLink }: { u: Account; onOpen(what: 'roles' | 'sessions' | 'end'): void; onLink(token: string, lost: Lost): void }) {
  const { t, date } = useI18n();
  const { session } = useSession();
  const branch = useBranch();
  const reset = useAction<{ token: string }>({ refresh, success: 'people.reset_made' });
  const makeLink = (lost: Lost) =>
    reset
      .runAsync({ path: `/v1/access/users/${u.id}/reset`, body: { lost } })
      .then((r) => onLink(r.token, lost))
      .catch(() => {});
  const me = session?.user?.kind === 'staff' && u.staffId !== null && session.user.staffId === u.staffId;
  return (
    <Row
      title={u.name}
      detail={
        <>
          <span className="block text-foreground">
            <Roles grants={u.grants} />
          </span>
          {u.handle}
          <span className="block">{u.seenAt ? t('people.last_seen', { date: date(u.seenAt, branch.timeZone), n: u.sessions }) : t('people.never_seen')}</span>
        </>
      }
      end={
        <Menu
          trigger={
            <Button variant="outline" aria-label={t('people.manage_name', { name: u.name })}>
              {t('people.manage')}
            </Button>
          }
        >
          <MenuItem onSelect={() => onOpen('roles')}>{t('people.change_roles')}</MenuItem>
          <MenuItem disabled={reset.busy} onSelect={() => makeLink('password')}>
            {t('people.reset_link')}
          </MenuItem>
          {!me && (
            <MenuItem disabled={reset.busy} onSelect={() => makeLink('authenticator')}>
              {t('people.authenticator_link')}
            </MenuItem>
          )}
          {!me && u.sessions > 0 && <MenuItem onSelect={() => onOpen('sessions')}>{t('people.sign_out_all')}</MenuItem>}
          {!me && !u.staffId && <MenuItem onSelect={() => onOpen('end')}>{t('people.close_account')}</MenuItem>}
        </Menu>
      }
    />
  );
}

function RolesForm({ u, onClose }: { u: Account; onClose(): void }) {
  const { t } = useI18n();
  const [grants, setGrants] = useState(u.grants);
  const save = useAction({ refresh: [['access'], ['session']], onDone: onClose });
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('people.roles_of', { name: u.name })}
      description={t('people.roles_hint')}
      footer={
        <Button busy={save.busy} disabled={grants.length === 0} onClick={() => save.run({ method: 'PUT', path: `/v1/access/users/${u.id}/grants`, body: { grants } })}>
          {t('people.save_roles')}
        </Button>
      }
    >
      <RolePicker value={grants} onValue={setGrants} allRoles />
      {grants.length === 0 && <Note tone="attention">{t('people.role_needed')}</Note>}
    </Sheet>
  );
}
