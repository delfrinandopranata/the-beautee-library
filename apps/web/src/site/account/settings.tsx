import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { PasswordInput } from '@/components/password.tsx';
import { Badge, Button, Checkbox, Choices, Failed, Field, Input, Loaded, PartFailed, Switch, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { firstWrong } from '@/lib/first-wrong';
import { useI18n } from '@/lib/i18n';
import { passwordProblem, passwordProof } from '@/lib/password';
import { useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { PasswordFields } from '../../staff/access/parts.tsx';

interface Profile {
  name: string;
  phone: string;
  locale: 'id' | 'en';
  contact: 'whatsapp' | 'phone' | 'email' | 'inbox' | 'none';
  marketing: boolean;
  version: number;
  handle: string;
}

export function ProfileForm() {
  const q = useQuery({ queryKey: ['my-profile'], queryFn: () => get<Profile>('/v1/me/profile') });
  return <Loaded query={q}>{(p) => <Details key={p.version} profile={p} />}</Loaded>;
}

const CONTACT = ['whatsapp', 'phone', 'email', 'inbox', 'none'] as const;

function Details({ profile }: { profile: Profile }) {
  const { t, setLocale } = useI18n();
  const { refresh } = useSession();
  const [p, setP] = useState(profile);
  const needsPhone = ['whatsapp', 'phone'].includes(p.contact) && !p.phone.trim();
  const [tried, setTried] = useState(false);
  const save = useAction({
    refresh: [['my-profile']],
    onDone: async () => {
      setLocale(p.locale);
      await refresh();
    },
  });
  const set = (change: Partial<Profile>) => setP({ ...p, ...change });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (needsPhone) return firstWrong(e.currentTarget);
    const { handle: _h, ...body } = p;
    save.run({ method: 'PUT', path: '/v1/me/profile', body: { ...body, name: p.name.trim(), phone: p.phone.trim() } });
  };
  return (
    <form onSubmit={submit} className="grid max-w-xl gap-6">
      <p>{t('account.signed_in_as', { email: p.handle })}</p>
      <Field label={t('common.name')}>
        <Input required maxLength={80} autoComplete="name" value={p.name} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field label={t('common.phone')} error={tried && needsPhone ? t('account.phone_needed') : undefined}>
        <Input type="tel" maxLength={20} autoComplete="tel" value={p.phone} onChange={(e) => set({ phone: e.target.value })} />
      </Field>
      <div className="grid gap-2">
        <p className="font-bold">{t('account.contact')}</p>
        <Choices
          layout="chips"
          label={t('account.contact')}
          value={p.contact}
          onValue={(contact) => set({ contact })}
          options={CONTACT.map((c) => ({ value: c, label: t(`account.contact.${c}`) }))}
        />
        <p className="text-sm text-muted-foreground">{t('account.contact_hint')}</p>
      </div>
      <div className="grid gap-2">
        <p className="font-bold">{t('account.language')}</p>
        <Choices
          layout="chips"
          label={t('account.language')}
          value={p.locale}
          onValue={(locale) => set({ locale })}
          options={[
            { value: 'id', label: <span lang="id">Bahasa Indonesia</span> },
            { value: 'en', label: <span lang="en">English</span> },
          ]}
        />
      </div>
      <Switch label={t('account.marketing')} hint={t('account.marketing_hint')} checked={p.marketing} onCheckedChange={(marketing) => set({ marketing })} />
      <div>
        <Button type="submit" busy={save.busy}>
          {t('account.details_save')}
        </Button>
      </div>
    </form>
  );
}

const TEXTS = ['products', 'communication', 'accessibility', 'other'] as const;
type Values = Partial<Record<(typeof TEXTS)[number] | 'quiet', string>>;

export function PreferenceForm() {
  const q = useQuery({ queryKey: ['my-preferences'], queryFn: () => get<{ values: Values; updatedAt: number | null }>('/v1/me/preferences') });
  return <Loaded query={q}>{(p) => <Wishes key={p.updatedAt ?? 0} values={p.values} />}</Loaded>;
}

function Wishes({ values }: { values: Values }) {
  const { t } = useI18n();
  const [v, setV] = useState<Values>(values);
  const save = useAction({ refresh: [['my-preferences']] });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.run({ method: 'PUT', path: '/v1/me/preferences', body: { ...Object.fromEntries(TEXTS.map((k) => [k, (v[k] ?? '').trim()])), quiet: v.quiet ?? '' } });
  };
  return (
    <form onSubmit={submit} className="grid max-w-xl gap-6">
      <p className="text-muted-foreground">{t('account.preferences_hint')}</p>
      <Checkbox
        label={t('preference.quiet')}
        hint={t('preference.quiet_hint')}
        checked={v.quiet === 'yes'}
        onCheckedChange={(x) => setV({ ...v, quiet: x === true ? 'yes' : '' })}
      />
      {TEXTS.map((k) => (
        <Field key={k} label={t(`preference.${k}`)} hint={t(`preference.${k}_hint`)} optional>
          <Textarea rows={2} maxLength={300} value={v[k] ?? ''} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
        </Field>
      ))}
      <div>
        <Button type="submit" busy={save.busy}>
          {t('account.preferences_save')}
        </Button>
      </div>
    </form>
  );
}

interface Device {
  id: string;
  device: string;
  startedAt: number;
  seenAt: number;
  current: boolean;
}

/** Plain names for the common browsers. Anything else is shown as sent. */
function deviceName(agent: string): string {
  const browser = /Edg\//.test(agent)
    ? 'Edge'
    : /SamsungBrowser/.test(agent)
      ? 'Samsung Internet'
      : /Firefox|FxiOS/.test(agent)
        ? 'Firefox'
        : /Chrome|CriOS/.test(agent)
          ? 'Chrome'
          : /Safari/.test(agent)
            ? 'Safari'
            : '';
  const system = /iPhone/.test(agent)
    ? 'iPhone'
    : /iPad/.test(agent)
      ? 'iPad'
      : /Android/.test(agent)
        ? 'Android'
        : /Windows/.test(agent)
          ? 'Windows'
          : /Mac OS/.test(agent)
            ? 'Mac'
            : /Linux/.test(agent)
              ? 'Linux'
              : '';
  return [browser, system].filter(Boolean).join(', ') || agent.slice(0, 60) || '?';
}

export function Devices() {
  const { t, date, time } = useI18n();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const q = useQuery({ queryKey: ['my-devices'], queryFn: () => get<{ sessions: Device[] }>('/v1/me/sessions') });
  const end = useAction({ refresh: [['my-devices']], success: 'account.device_ended' });
  return (
    <section className="grid max-w-xl gap-3">
      <h2>{t('account.devices')}</h2>
      <Loaded query={q} rows={2}>
        {({ sessions }) => (
          <ul className="border-t border-border">
            {sessions.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3">
                <span>
                  <span className="block font-bold">{deviceName(s.device)}</span>
                  <span className="block text-sm text-muted-foreground">{t('account.device_seen', { date: date(s.seenAt, zone), time: time(s.seenAt, zone) })}</span>
                </span>
                {s.current ? (
                  <Badge>{t('account.device_this')}</Badge>
                ) : (
                  <Button variant="outline" busy={end.busy} onClick={() => end.run({ path: `/v1/me/sessions/${s.id}/revoke` })}>
                    {t('account.device_end')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Loaded>
    </section>
  );
}

export function PasswordChange() {
  const { t } = useI18n();
  const profile = useQuery({ queryKey: ['my-profile'], queryFn: () => get<Profile>('/v1/me/profile') });
  const handle = profile.data?.handle ?? '';
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [tried, setTried] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const save = useAction({ success: 'account.password_changed', refresh: [['my-devices']], quiet: true });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!handle || passwordProblem(password, handle)) return firstWrong(e.currentTarget);
    setWorking(true);
    setError(null);
    try {
      const [old, proof] = [await passwordProof('client', handle, current), await passwordProof('client', handle, password)];
      await save.runAsync({ path: '/v1/me/password', body: { current: old, proof } });
      setCurrent('');
      setPassword('');
      setTried(false);
    } catch (x) {
      setError(x);
    } finally {
      setWorking(false);
    }
  };
  return (
    <section className="grid max-w-xl gap-3">
      <h2>{t('account.password_change')}</h2>
      <p className="text-muted-foreground">{t('account.password_change_hint')}</p>
      <form onSubmit={submit} className="grid gap-5">
        {/* Password managers need to know which account this is. */}
        <input type="email" autoComplete="username" value={handle} readOnly hidden />
        <PartFailed query={profile} part={t('account.title')} />
        {error !== null && <Failed error={error} />}
        <Field label={t('account.password_current')}>
          <PasswordInput autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <PasswordFields value={password} onValue={setPassword} handle={handle} show={tried} />
        <div>
          <Button type="submit" busy={working} disabled={!handle}>
            {t('account.password_save')}
          </Button>
        </div>
      </form>
    </section>
  );
}
