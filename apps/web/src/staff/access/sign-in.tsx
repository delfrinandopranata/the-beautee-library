import { type FormEvent, useState } from 'react';
import { Link } from 'react-router';
import { PasswordInput } from '@/components/password.tsx';
import { Button, Failed, Field, Input } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { passwordProof } from '@/lib/password';
import { useAction } from '@/lib/use-action';

/** The sign-in of the team. What follows differs: the workspace opens, or the page underneath goes on. */
export function SignIn({ onDone }: { onDone(): Promise<void> }) {
  const { t } = useI18n();
  const [handle, setHandle] = useState('');
  const [password, setPassword] = useState('');
  const [second, setSecond] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const action = useAction({ success: null, quiet: true });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setWorking(true);
    setError(null);
    try {
      const proof = await passwordProof('staff', handle, password);
      await action.runAsync({ path: '/v1/auth/login', body: { kind: 'staff', handle: handle.trim(), proof, second: second.trim() } });
      await onDone();
    } catch (err) {
      setError(err);
      setSecond('');
    } finally {
      setWorking(false);
    }
  };
  return (
    <form onSubmit={submit} className="grid gap-5">
      {error !== null && <Failed error={error} />}
      <Field label={t('common.email')}>
        <Input type="email" autoComplete="username" required value={handle} onChange={(e) => setHandle(e.target.value)} />
      </Field>
      <Field label={t('staff.password')}>
        <PasswordInput autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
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
  );
}
