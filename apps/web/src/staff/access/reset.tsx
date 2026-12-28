import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { PasswordInput } from '@/components/password.tsx';
import { Button, Choices, Failed, Field, Input, Loaded } from '@/components/ui';
import { ApiFailure, ask } from '@/lib/api';
import { firstWrong } from '@/lib/first-wrong';
import { useI18n } from '@/lib/i18n';
import { passwordProblem, passwordProof } from '@/lib/password';
import { useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { AccessFrame } from './frame.tsx';
import { type InviteView, linkToken } from './invite.tsx';
import { Authenticator, PasswordFields, RecoveryCodes, useTotpSecret } from './parts.tsx';

export default function Reset() {
  const { t } = useI18n();
  const [token, setToken] = useState(linkToken);
  if (!token)
    return (
      <AccessFrame title={t('staff.recover')} description={t('staff.recover_hint')}>
        <Recover onToken={setToken} />
      </AccessFrame>
    );
  return <Open token={token} />;
}

/** The link itself knows what it replaces. */
function Open({ token }: { token: string }) {
  const { t } = useI18n();
  const q = useQuery({ queryKey: ['invite', token], queryFn: () => ask<InviteView>('/v1/auth/invite', { token }), retry: false, staleTime: Infinity });
  const factor = q.data?.replaces === 'authenticator';
  return (
    <AccessFrame title={t(factor ? 'staff.new_authenticator' : 'staff.reset')} {...(factor ? { description: t('staff.new_authenticator_hint') } : {})}>
      <Loaded query={q}>{(d) => (factor ? <Replace token={token} handle={d.handle} /> : <Change token={token} handle={d.handle} />)}</Loaded>
    </AccessFrame>
  );
}

/** For an owner who is locked out. The operator's setup key only opens a link that still needs the factor they did not lose. */
function Recover({ onToken }: { onToken(t: string): void }) {
  const { t } = useI18n();
  const [handle, setHandle] = useState('');
  const [key, setKey] = useState('');
  const [lost, setLost] = useState<'password' | 'authenticator'>('password');
  const action = useAction<{ token: string }>({ success: null, quiet: true, onDone: (r) => onToken(r.token) });
  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        action.run({ path: '/v1/setup/recover', body: { handle: handle.trim(), setupToken: key.trim(), lost } });
      }}
    >
      {action.error && <Failed error={action.error} />}
      <Choices<'password' | 'authenticator'>
        label={t('staff.lost')}
        value={lost}
        onValue={setLost}
        options={[
          { value: 'password', label: t('staff.lost_password'), hint: t('staff.lost_password_hint') },
          { value: 'authenticator', label: t('staff.lost_authenticator'), hint: t('staff.lost_authenticator_hint') },
        ]}
      />
      <Field label={t('common.email')}>
        <Input type="email" autoComplete="username" required value={handle} onChange={(e) => setHandle(e.target.value)} />
      </Field>
      <Field label={t('staff.setup_key')} hint={t('staff.setup_key_hint')}>
        <PasswordInput autoComplete="off" required minLength={16} value={key} onChange={(e) => setKey(e.target.value)} />
      </Field>
      <Button type="submit" size="lg" busy={action.busy}>
        {t('common.next')}
      </Button>
    </form>
  );
}

function Change({ token, handle }: { token: string; handle: string }) {
  const { t } = useI18n();
  const go = useNavigate();
  const [password, setPassword] = useState('');
  const [second, setSecond] = useState('');
  const [tried, setTried] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const action = useAction({ success: null, quiet: true });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (passwordProblem(password, handle)) return firstWrong(e.currentTarget);
    setWorking(true);
    setError(null);
    try {
      await action.runAsync({ path: '/v1/auth/reset', body: { token, proof: await passwordProof('staff', handle, password), second: second.trim() } });
      toast.success(t('staff.reset_done'));
      go('/team/login', { replace: true });
    } catch (err) {
      setError(err);
      setSecond('');
    } finally {
      setWorking(false);
    }
  };
  return (
    <form className="grid gap-5" onSubmit={submit}>
      {error !== null && <Failed error={error} />}
      <Field label={t('common.email')}>
        <Input value={handle} readOnly autoComplete="username" />
      </Field>
      <PasswordFields value={password} onValue={setPassword} handle={handle} show={tried} />
      <Field label={t('staff.code')} hint={t('staff.code_hint')}>
        <Input autoComplete="one-time-code" required value={second} onChange={(e) => setSecond(e.target.value)} />
      </Field>
      <Button type="submit" size="lg" busy={working}>
        {t('staff.reset')}
      </Button>
    </form>
  );
}

/** A new authenticator for someone who still knows the password. */
function Replace({ token, handle }: { token: string; handle: string }) {
  const { t } = useI18n();
  const go = useNavigate();
  const { session } = useSession();
  const secret = useTotpSecret();
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const action = useAction<{ recoveryCodes: string[] }>({ success: null, quiet: true });
  if (codes) return <RecoveryCodes codes={codes} action={t('staff.sign_in')} onDone={() => go('/team/login', { replace: true })} />;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setWorking(true);
    setError(null);
    try {
      const proof = await passwordProof('staff', handle, password);
      setCodes((await action.runAsync({ path: '/v1/auth/authenticator', body: { token, proof, totpSecret: secret, totpCode: code } })).recoveryCodes);
    } catch (err) {
      setError(err);
      setCode('');
    } finally {
      setWorking(false);
    }
  };
  const failed = (c: string) => error instanceof ApiFailure && error.code === c;
  return (
    <form className="grid gap-5" onSubmit={submit}>
      {error !== null && !failed('bad_totp') && !failed('bad_password') && <Failed error={error} />}
      <Field label={t('common.email')}>
        <Input value={handle} readOnly autoComplete="username" />
      </Field>
      <Field label={t('staff.password')} error={failed('bad_password') ? t('error.bad_password') : undefined}>
        <PasswordInput autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <Authenticator handle={handle} salon={session?.salon ?? ''} secret={secret} code={code} onCode={setCode} error={failed('bad_totp') ? t('error.bad_totp') : undefined} />
      <Button type="submit" size="lg" busy={working}>
        {t('staff.connect_authenticator')}
      </Button>
    </form>
  );
}
