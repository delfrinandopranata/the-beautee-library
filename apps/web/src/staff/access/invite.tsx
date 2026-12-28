import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button, Failed, Field, Input, Loaded, Note } from '@/components/ui';
import { ApiFailure, ask } from '@/lib/api';
import { firstWrong } from '@/lib/first-wrong';
import { useI18n } from '@/lib/i18n';
import { passwordProblem, passwordProof } from '@/lib/password';
import { useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { AccessFrame } from './frame.tsx';
import { Authenticator, PasswordFields, RecoveryCodes, useTotpSecret } from './parts.tsx';

export interface InviteView {
  kind: 'staff' | 'reset';
  handle: string;
  name: string;
  replaces: 'password' | 'authenticator';
}
/** The token sits after the # so it never reaches a server log. */
export const linkToken = () => location.hash.slice(1);

export default function Invite() {
  const { t } = useI18n();
  const [token] = useState(linkToken);
  const q = useQuery({ queryKey: ['invite', token], queryFn: () => ask<InviteView>('/v1/auth/invite', { token }), enabled: Boolean(token), retry: false, staleTime: Infinity });
  return (
    <AccessFrame title={t('staff.invite')} description={t('staff.invite_hint')}>
      {/* An address without its key was cut off when it was copied. Trying again would not help. */}
      {token ? <Loaded query={q}>{(d) => <Accept token={token} invite={d} />}</Loaded> : <Note tone="attention">{t('staff.invite_incomplete')}</Note>}
    </AccessFrame>
  );
}

function Accept({ token, invite }: { token: string; invite: InviteView }) {
  const { t, locale } = useI18n();
  const go = useNavigate();
  const { session, refresh } = useSession();
  const secret = useTotpSecret();
  const [name, setName] = useState(invite.name);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [tried, setTried] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const action = useAction<{ recoveryCodes: string[] }>({ success: null, quiet: true });
  if (codes)
    return (
      <RecoveryCodes
        codes={codes}
        onDone={async () => {
          await refresh();
          go('/team', { replace: true });
        }}
      />
    );
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (passwordProblem(password, invite.handle)) return firstWrong(e.currentTarget);
    setWorking(true);
    setError(null);
    try {
      const proof = await passwordProof('staff', invite.handle, password);
      setCodes((await action.runAsync({ path: '/v1/auth/invite/accept', body: { token, name, proof, totpSecret: secret, totpCode: code, locale } })).recoveryCodes);
    } catch (err) {
      setError(err);
      setCode('');
    } finally {
      setWorking(false);
    }
  };
  const badCode = error instanceof ApiFailure && error.code === 'bad_totp';
  return (
    <form onSubmit={submit} className="grid gap-5">
      {error !== null && !badCode && <Failed error={error} />}
      <Field label={t('common.email')}>
        <Input value={invite.handle} readOnly autoComplete="username" />
      </Field>
      <Field label={t('common.name')}>
        <Input required maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <PasswordFields value={password} onValue={setPassword} handle={invite.handle} show={tried} />
      <Authenticator handle={invite.handle} salon={session?.salon ?? ''} secret={secret} code={code} onCode={setCode} error={badCode ? t('error.bad_totp') : undefined} />
      <Button type="submit" size="lg" busy={working}>
        {t('staff.create_account')}
      </Button>
    </form>
  );
}
