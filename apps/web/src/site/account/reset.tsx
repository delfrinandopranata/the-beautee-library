import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Button, Failed, Field, Input } from '@/components/ui';
import { firstWrong } from '@/lib/first-wrong';
import { useI18n } from '@/lib/i18n';
import { passwordProblem, passwordProof } from '@/lib/password';
import { useAction } from '@/lib/use-action';
import { PasswordFields } from '../../staff/access/parts.tsx';
import { Page } from './parts.tsx';

/** The desk code only works together with the email of the account it was made for. */
async function resetToken(email: string, code: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`reset:${email.trim().toLowerCase()}:${code}`)));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

export default function ResetPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [handle, setHandle] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [tried, setTried] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const save = useAction({ success: 'account.password_changed', quiet: true });
  const clean = code.toUpperCase().replace(/[\s-]/g, '');
  const codeOk = /^[A-Z2-9]{8}$/.test(clean);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!codeOk || passwordProblem(password, handle)) return firstWrong(e.currentTarget);
    setWorking(true);
    setError(null);
    try {
      const proof = await passwordProof('client', handle, password);
      await save.runAsync({ path: '/v1/auth/reset', body: { token: await resetToken(handle, clean), proof } });
      navigate('/account', { replace: true });
    } catch (x) {
      setError(x);
      setWorking(false);
    }
  };
  return (
    <Page>
      <PageHeader title={t('account.reset')} description={t('account.reset_hint')} />
      <div className="max-w-md">
        <form onSubmit={submit} className="grid gap-5">
          {error !== null && <Failed error={error} />}
          <Field label={t('common.email')}>
            <Input type="email" autoComplete="username" required value={handle} onChange={(e) => setHandle(e.target.value)} />
          </Field>
          <Field label={t('account.reset_code')} error={tried && !codeOk ? t('account.reset_code_wrong') : undefined}>
            <Input autoComplete="one-time-code" autoCapitalize="characters" required maxLength={12} value={code} onChange={(e) => setCode(e.target.value)} className="tabular" />
          </Field>
          <PasswordFields value={password} onValue={setPassword} handle={handle} show={tried} />
          <Button type="submit" size="lg" busy={working}>
            {t('account.password_save')}
          </Button>
        </form>
      </div>
    </Page>
  );
}
