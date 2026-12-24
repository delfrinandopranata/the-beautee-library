import { type FormEvent, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { Button, Failed, Field, Input } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { passwordProof } from '@/lib/password';
import { useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { AccessFrame } from './frame.tsx';

export default function Login() {
  const { t } = useI18n();
  const { session, refresh } = useSession();
  const [params] = useSearchParams();
  const [handle, setHandle] = useState('');
  const [password, setPassword] = useState('');
  const [second, setSecond] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const action = useAction({ success: null, quiet: true });
  if (session?.setupNeeded) return <Navigate to="/setup" replace />;
  if (session?.user?.kind === 'staff') {
    // Only paths inside the workspace are followed.
    const next = params.get('next') ?? '';
    return <Navigate to={/^\/team(\/[\w\-/]*)?$/.test(next) ? next : '/team'} replace />;
  }
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setWorking(true);
    setError(null);
    try {
      const proof = await passwordProof('staff', handle, password);
      await action.runAsync({ path: '/v1/auth/login', body: { kind: 'staff', handle: handle.trim(), proof, second: second.trim() } });
      await refresh();
    } catch (err) {
      setError(err);
      setSecond('');
    } finally {
      setWorking(false);
    }
  };
  return (
    <AccessFrame title={t('staff.sign_in')} description={t('staff.sign_in_hint')}>
      <form onSubmit={submit} className="grid gap-5">
        {error !== null && <Failed error={error} />}
        <Field label={t('common.email')}>
          <Input type="email" autoComplete="username" required value={handle} onChange={(e) => setHandle(e.target.value)} />
        </Field>
        <Field label={t('staff.password')}>
          <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Field label={t('staff.code')} hint={t('staff.code_hint')}>
          <Input autoComplete="one-time-code" required value={second} onChange={(e) => setSecond(e.target.value)} className="tabular" />
        </Field>
        <Button type="submit" size="lg" busy={working}>
          {t('staff.sign_in')}
        </Button>
        <p className="text-muted-foreground">
          {t('staff.forgot')}{' '}
          <Link className="underline underline-offset-4" to="/team/reset">
            {t('staff.forgot_owner')}
          </Link>
        </p>
      </form>
    </AccessFrame>
  );
}
