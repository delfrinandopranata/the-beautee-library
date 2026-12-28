import { type FormEvent, useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { PasswordInput } from '@/components/password.tsx';
import { Button, Failed, Field, Input, Loading, Select } from '@/components/ui';
import { ApiFailure } from '@/lib/api';
import { firstWrong } from '@/lib/first-wrong';
import { useI18n } from '@/lib/i18n';
import { passwordProblem, passwordProof } from '@/lib/password';
import { useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { place, ZONES } from '@/lib/zones';
import { AccessFrame } from './frame.tsx';
import { Authenticator, PasswordFields, RecoveryCodes, useTotpSecret } from './parts.tsx';

const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'utama';

export default function Setup() {
  const { t, locale, zone } = useI18n();
  const go = useNavigate();
  const { session, refresh } = useSession();
  const secret = useTotpSecret();
  const [f, set] = useState({ setupToken: '', salon: 'The Beautee Library', name: '', handle: '', branch: '', timeZone: 'Asia/Jakarta' });
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [tried, setTried] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const action = useAction<{ recoveryCodes: string[] }>({ success: null, quiet: true });
  if (codes)
    return (
      <AccessFrame title={t('staff.recovery')}>
        <RecoveryCodes
          codes={codes}
          onDone={async () => {
            await refresh();
            go('/team', { replace: true });
          }}
        />
      </AccessFrame>
    );
  if (!session)
    return (
      <div className="p-6">
        <Loading />
      </div>
    );
  if (!session.setupNeeded) return <Navigate to="/team" replace />;
  const bind = (k: keyof typeof f) => ({ value: f[k], onChange: (e: { target: { value: string } }) => set({ ...f, [k]: e.target.value }), required: true });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (passwordProblem(password, f.handle)) return firstWrong(e.currentTarget);
    setWorking(true);
    setError(null);
    try {
      const proof = await passwordProof('staff', f.handle, password);
      const r = await action.runAsync({
        path: '/v1/setup',
        body: {
          setupToken: f.setupToken.trim(),
          salon: f.salon,
          name: f.name,
          handle: f.handle.trim(),
          proof,
          totpSecret: secret,
          totpCode: code,
          locale,
          branch: { name: f.branch, slug: slugify(f.branch), timeZone: f.timeZone },
        },
      });
      setCodes(r.recoveryCodes);
    } catch (err) {
      setError(err);
      setCode('');
    } finally {
      setWorking(false);
    }
  };
  const badCode = error instanceof ApiFailure && error.code === 'bad_totp';
  return (
    <AccessFrame title={t('staff.setup')} description={t('staff.setup_hint')}>
      <form onSubmit={submit} className="grid gap-5">
        <Field label={t('staff.setup_key')} hint={t('staff.setup_key_hint')}>
          <PasswordInput autoComplete="off" minLength={16} {...bind('setupToken')} />
        </Field>
        <h2 className="mt-4">{t('staff.setup_salon')}</h2>
        <Field label={t('staff.salon_name')}>
          <Input maxLength={80} {...bind('salon')} />
        </Field>
        <Field label={t('staff.first_outlet')} hint={t('staff.first_outlet_hint')}>
          <Input maxLength={80} {...bind('branch')} />
        </Field>
        <Field label={t('staff.time_zone')}>
          <Select value={f.timeZone} onChange={(e) => set({ ...f, timeZone: e.target.value })}>
            {ZONES.map((z) => (
              <option key={z} value={z}>
                {zone(z)} ({place(z)})
              </option>
            ))}
          </Select>
        </Field>
        <h2 className="mt-4">{t('staff.setup_owner')}</h2>
        <Field label={t('common.name')}>
          <Input maxLength={80} autoComplete="name" {...bind('name')} />
        </Field>
        <Field label={t('common.email')}>
          <Input type="email" autoComplete="username" {...bind('handle')} />
        </Field>
        <PasswordFields value={password} onValue={setPassword} handle={f.handle} show={tried} />
        <Authenticator handle={f.handle} salon={f.salon} secret={secret} code={code} onCode={setCode} error={badCode ? t('error.bad_totp') : undefined} />
        {error !== null && !badCode && <Failed error={error} />}
        <Button type="submit" size="lg" busy={working}>
          {t('staff.setup_create')}
        </Button>
      </form>
    </AccessFrame>
  );
}
