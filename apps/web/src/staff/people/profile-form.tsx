import { type FormEvent, useState } from 'react';
import { asTyped, Button, Field, Input, Note, Sheet, Switch, Textarea } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import type { Profile } from './parts.tsx';

const toSlug = (name: string) =>
  name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
const words = (v: string) =>
  v
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

function useDraft(profile?: Profile) {
  const [d, setD] = useState({
    name: profile?.name ?? '',
    slug: profile?.slug ?? '',
    titleId: profile?.title.id ?? '',
    titleEn: profile?.title.en ?? '',
    bioId: profile?.bio.id ?? '',
    bioEn: profile?.bio.en ?? '',
    languages: profile?.languages.join(', ') ?? '',
    specialties: profile?.specialties.join(', ') ?? '',
  });
  const body = { ...d, slug: d.slug || toSlug(d.name), languages: words(d.languages), specialties: words(d.specialties) };
  return { d, set: (patch: Partial<typeof d>) => setD({ ...d, ...patch }), body };
}

function Fields({ d, set }: Pick<ReturnType<typeof useDraft>, 'd' | 'set'>) {
  const { t } = useI18n();
  return (
    <>
      <Field label={t('common.name')} hint={t('people.name_hint')}>
        <Input required maxLength={80} autoComplete="off" value={d.name} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label={t('people.job_id')} optional>
          <Input lang="id" maxLength={80} value={d.titleId} onChange={(e) => set({ titleId: e.target.value })} />
        </Field>
        <Field label={t('people.job_en')} optional>
          <Input lang="en" maxLength={80} value={d.titleEn} onChange={(e) => set({ titleEn: e.target.value })} />
        </Field>
      </div>
      <Field label={t('people.bio_id')} optional>
        <Textarea lang="id" maxLength={1500} value={d.bioId} onChange={(e) => set({ bioId: e.target.value })} />
      </Field>
      <Field label={t('people.bio_en')} optional>
        <Textarea lang="en" maxLength={1500} value={d.bioEn} onChange={(e) => set({ bioEn: e.target.value })} />
      </Field>
      <Field label={t('people.languages')} optional hint={t('people.commas')}>
        <Input value={d.languages} onChange={(e) => set({ languages: e.target.value })} />
      </Field>
      <Field label={t('people.specialties')} optional hint={t('people.commas')}>
        <Input value={d.specialties} onChange={(e) => set({ specialties: e.target.value })} />
      </Field>
      <Field label={t('people.address')} hint={t('people.address_hint', { path: `/${d.slug || toSlug(d.name) || '…'}` })}>
        <Input
          {...asTyped}
          pattern="[a-z0-9]+(-[a-z0-9]+)*"
          maxLength={60}
          placeholder={toSlug(d.name)}
          value={d.slug}
          onChange={(e) => set({ slug: e.target.value.toLowerCase() })}
        />
      </Field>
    </>
  );
}

/** Add someone, or change how clients see them. */
export function ProfileForm({ profile, onClose, onSaved }: { profile?: Profile; onClose(): void; onSaved?(id: string): void }) {
  const { t } = useI18n();
  const branch = useBranch();
  const { d, set, body } = useDraft(profile);
  const [shown, setShown] = useState(profile?.profileState === 'published');
  const save = useAction<{ id?: string }>({
    refresh: [['team', branch.id]],
    onDone: (r) => {
      onClose();
      if (r.id) onSaved?.(r.id);
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (profile)
      save.run({
        method: 'PUT',
        path: `/v1/branches/${branch.id}/team/${profile.id}`,
        body: { profile: body, profileState: shown ? 'published' : 'draft', version: profile.version },
      });
    else save.run({ path: `/v1/branches/${branch.id}/team`, body });
  };
  return (
    <Sheet
      open
      wide
      onOpenChange={onClose}
      title={profile ? t('people.edit_profile') : t('people.add')}
      description={profile ? undefined : t('people.add_hint')}
      footer={
        <Button type="submit" form="profile" busy={save.busy}>
          {profile ? t('common.save') : t('people.add')}
        </Button>
      }
    >
      <form id="profile" onSubmit={submit} className="grid gap-5">
        <Fields d={d} set={set} />
        {profile && <Switch label={t('people.show_to_clients')} hint={t('people.show_to_clients_hint')} checked={shown} onCheckedChange={setShown} />}
      </form>
    </Sheet>
  );
}

export function OwnProfileForm({ profile }: { profile: Profile }) {
  const { t } = useI18n();
  const branch = useBranch();
  const { d, set, body } = useDraft(profile);
  const save = useAction({ refresh: [['my-profile']] });
  return (
    <form
      className="grid max-w-2xl gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        save.run({ method: 'PUT', path: `/v1/branches/${branch.id}/team/${profile.id}`, body: { profile: body, profileState: 'draft', version: profile.version } });
      }}
    >
      <Note tone={profile.profileState === 'published' ? 'success' : 'attention'}>{t(profile.profileState === 'published' ? 'people.own_shown' : 'people.own_waiting')}</Note>
      <Fields d={d} set={set} />
      <Button type="submit" className="justify-self-start" busy={save.busy}>
        {t('people.send_for_approval')}
      </Button>
    </form>
  );
}
