import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { Button, Failed, Field, Input, Loaded } from '@/components/ui';
import { ask } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { passwordProblem, passwordProof } from '@/lib/password';
import { useAction } from '@/lib/use-action';
import { AccessFrame } from './frame.tsx';
import { type InviteView, linkToken } from './invite.tsx';
import { PasswordFields } from './parts.tsx';

export default function Reset() {
  const { t } = useI18n();
  const [token, setToken] = useState(linkToken);
  if (!token)
    return (
      <AccessFrame title={t('staff.recover')} description={t('staff.recover_hint')}>
        <Recover onToken={setToken} />
      </AccessFrame>
    );
  return (
    <AccessFrame title={t('staff.reset')}>
      <Change token={token} />
    </AccessFrame>
  );
}

/** For an owner who lost the password. The operator's setup key only opens a link that still needs the second factor. */
function Recover({ onToken }: { onToken(t: string): void }) {
  const { t } = useI18n();
  const [handle, setHandle] = useState('');
  const [key, setKey] = useState('');
  const action = useAction<{ token: string }>({ success: null, quiet: true, onDone: (r) => onToken(r.token) });
  return (
    <form
      className="grid gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        action.run({ path: '/v1/setup/recover', body: { handle: handle.trim(), setupToken: key.trim() } });
      }}
    >
      {action.error && <Failed error={action.error} />}
      <Field label={t('common.email')}>
        <Input type="email" autoComplete="username" required value={handle} onChange={(e) => setHandle(e.target.value)} />
      </Field>
      <Field label={t('staff.setup_key')} hint={t('staff.setup_key_hint')}>
        <Input type="password" autoComplete="off" required minLength={16} value={key} onChange={(e) => setKey(e.target.value)} />
      </Field>
      <Button type="submit" size="lg" busy={action.busy}>
        {t('common.next')}
      </Button>
    </form>
  );
}

function Change({ token }: { token: string }) {
  const { t } = useI18n();
  const go = useNavigate();
  const [password, setPassword] = useState('');
  const [second, setSecond] = useState('');
  const [tried, setTried] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const action = useAction({ success: null, quiet: true });
  const q = useQuery({ queryKey: ['invite', token], queryFn: () => ask<InviteView>('/v1/auth/invite', { token }), retry: false, staleTime: Infinity });
  const submit = async (e: FormEvent, handle: string) => {
    e.preventDefault();
    setTried(true);
    if (passwordProblem(password, handle)) return;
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
    <Loaded query={q}>
      {(d) => (
        <form className="grid gap-5" onSubmit={(e) => submit(e, d.handle)}>
          {error !== null && <Failed error={error} />}
          <Field label={t('common.email')}>
            <Input value={d.handle} readOnly autoComplete="username" />
          </Field>
          <PasswordFields value={password} onValue={setPassword} handle={d.handle} show={tried} />
          <Field label={t('staff.code')} hint={t('staff.code_hint')}>
            <Input autoComplete="one-time-code" required value={second} onChange={(e) => setSecond(e.target.value)} />
          </Field>
          <Button type="submit" size="lg" busy={working}>
            {t('staff.reset')}
          </Button>
        </form>
      )}
    </Loaded>
  );
}
