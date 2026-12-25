import { type FormEvent, type ReactNode, useState } from 'react';
import { Button, Checkbox, Field, Input, Select, Sheet } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { FRONT_LINE, type Grant, OneTimeLink, ROLES, type Role } from './parts.tsx';

/** Choose what someone does in each outlet. Owners cover all outlets at once. */
export function RolePicker({ value, onValue, allRoles }: { value: Grant[]; onValue(v: Grant[]): void; allRoles: boolean }) {
  const { t } = useI18n();
  const { session } = useSession();
  const outlets = (session?.branches ?? []).filter((b) => b.permissions.includes('staff.manage'));
  const roles = ROLES.filter((r) => r !== 'owner' && (allRoles || FRONT_LINE.includes(r)));
  const owner = value.some((g) => g.role === 'owner');
  const toggle = (g: Grant, on: boolean) => onValue(on ? [...value, g] : value.filter((x) => x.role !== g.role || x.branchId !== g.branchId));
  return (
    <div className="grid gap-5">
      {allRoles && (
        <Checkbox
          label={t('people.role.owner')}
          hint={t('people.role_hint.owner')}
          checked={owner}
          onCheckedChange={(v) => onValue(v === true ? [{ role: 'owner', branchId: null }] : [])}
        />
      )}
      {!owner &&
        outlets.map((b) => (
          <fieldset key={b.id}>
            <legend className="font-serif text-xl font-bold">{b.name}</legend>
            {roles.map((role) => (
              <Checkbox
                key={role}
                label={t(`people.role.${role}`)}
                hint={t(`people.role_hint.${role}`)}
                checked={value.some((g) => g.role === role && g.branchId === b.id)}
                onCheckedChange={(v) => toggle({ role, branchId: b.id }, v === true)}
              />
            ))}
          </fieldset>
        ))}
    </div>
  );
}

export function InviteForm({
  person,
  unlinked = [],
  start,
  notice,
  onClose,
}: {
  person?: { id: string; name: string };
  unlinked?: { id: string; name: string }[];
  start?: { role: Role; branchId: string };
  notice?: ReactNode;
  onClose(): void;
}) {
  const { t, date, time } = useI18n();
  const { session, branch } = useSession();
  const [name, setName] = useState(person?.name ?? '');
  const [handle, setHandle] = useState('');
  const [staffId, setStaff] = useState(person?.id ?? '');
  const [roles, setRoles] = useState<Grant[]>(start ? [start] : []);
  const [made, setMade] = useState<{ token: string; expiresAt: number } | null>(null);
  const invite = useAction<{ token: string; expiresAt: number }>({ refresh: [['access']], success: 'people.invite_made', onDone: setMade });
  const owner = session?.user?.kind === 'staff' && session.user.owner;
  const zone = branch?.timeZone ?? 'Asia/Jakarta';
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (roles.length) invite.run({ path: '/v1/access/invites', body: { name, handle, roles, staffId: staffId || null } });
  };
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('people.invite')}
      description={made ? undefined : t('people.invite_hint')}
      footer={
        made ? (
          <Button variant="outline" onClick={onClose}>
            {t('common.close')}
          </Button>
        ) : (
          <Button type="submit" form="invite" busy={invite.busy} disabled={roles.length === 0}>
            {t('people.make_link')}
          </Button>
        )
      }
    >
      {made ? (
        <OneTimeLink
          url={`${location.origin}/team/invite#${made.token}`}
          hint={t('people.invite_link_hint', { name, date: date(made.expiresAt, zone), time: time(made.expiresAt, zone) })}
        />
      ) : (
        <form id="invite" onSubmit={submit} className="grid gap-5">
          {notice}
          {!person && unlinked.length > 0 && (
            <Field label={t('people.on_list_already')} hint={t('people.on_list_already_hint')}>
              <Select
                value={staffId}
                onChange={(e) => {
                  setStaff(e.target.value);
                  const p = unlinked.find((u) => u.id === e.target.value);
                  if (p) setName(p.name);
                }}
              >
                <option value="">{t('people.not_on_list_yet')}</option>
                {unlinked.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label={t('common.name')}>
            <Input required maxLength={80} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label={t('common.email')} hint={t('people.email_hint')}>
            <Input required type="email" autoComplete="off" value={handle} onChange={(e) => setHandle(e.target.value)} />
          </Field>
          <RolePicker value={roles} onValue={setRoles} allRoles={owner === true} />
        </form>
      )}
    </Sheet>
  );
}
