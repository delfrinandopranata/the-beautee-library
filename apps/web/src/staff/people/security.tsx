import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Failed, Field, Input, Loaded, Note } from '@/components/ui';
import { ApiFailure, get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { Authenticator, RecoveryCodes, useTotpSecret } from '../access/parts.tsx';
import { List, Row, Section } from '../stock/parts.tsx';

interface Device {
  id: string;
  device: string;
  startedAt: number;
  seenAt: number;
  current: boolean;
}

/** "Chrome, Android" instead of the long text a browser sends. */
export function deviceName(agent: string): string {
  const browser = /Edg/.test(agent)
    ? 'Edge'
    : /OPR|Opera/.test(agent)
      ? 'Opera'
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
          : /Mac OS|Macintosh/.test(agent)
            ? 'Mac'
            : /Linux/.test(agent)
              ? 'Linux'
              : '';
  return [browser, system].filter(Boolean).join(', ') || agent.slice(0, 40);
}

export default function Security() {
  const { t, date, time } = useI18n();
  const branch = useBranch();
  const query = useQuery({ queryKey: ['my-sessions'], queryFn: () => get<{ sessions: Device[] }>('/v1/me/sessions') });
  const revoke = useAction({ refresh: [['my-sessions']], success: 'people.signed_out' });
  const [codes, setCodes] = useState<string[] | null>(null);
  if (codes)
    return (
      <div className="max-w-xl">
        <PageHeader title={t('staff.recovery')} />
        <RecoveryCodes codes={codes} onDone={() => setCodes(null)} />
      </div>
    );
  return (
    <div className="max-w-3xl">
      <PageHeader title={t('staff.security')} description={t('people.security_hint')} />
      <Section title={t('people.devices')} hint={t('people.devices_hint')}>
        <Loaded query={query} rows={2}>
          {({ sessions }) => (
            <List label={t('people.devices')}>
              {sessions.map((s) => {
                const name = deviceName(s.device) || t('people.unknown_device');
                return (
                  <Row
                    key={s.id}
                    title={name}
                    detail={
                      <>
                        {t('people.device_since', { date: date(s.startedAt, branch.timeZone, 'full') })}
                        <span className="block">{t('people.device_seen', { date: date(s.seenAt, branch.timeZone), time: time(s.seenAt, branch.timeZone) })}</span>
                      </>
                    }
                    end={
                      s.current ? (
                        <Badge tone="success">{t('people.this_device')}</Badge>
                      ) : (
                        <Button
                          variant="outline"
                          busy={revoke.busy}
                          aria-label={t('people.sign_out_device', { name })}
                          onClick={() => revoke.run({ path: `/v1/me/sessions/${s.id}/revoke` })}
                        >
                          {t('staff.sign_out')}
                        </Button>
                      )
                    }
                  />
                );
              })}
            </List>
          )}
        </Loaded>
      </Section>
      <NewCodes onCodes={setCodes} />
      <NewAuthenticator onCodes={setCodes} />
      <Section title={t('people.password')}>
        <Note>{t('people.password_hint')}</Note>
      </Section>
    </div>
  );
}

function NewCodes({ onCodes }: { onCodes(codes: string[]): void }) {
  const { t, problem } = useI18n();
  const [totpCode, setCode] = useState('');
  const save = useAction<{ recoveryCodes: string[] }>({ success: null, quiet: true, onDone: (r) => onCodes(r.recoveryCodes) });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.run({ path: '/v1/me/recovery-codes', body: { totpCode } });
  };
  return (
    <Section title={t('people.recovery')} hint={t('people.recovery_hint')}>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
        <Field label={t('staff.code')} error={save.error ? problem(save.error) : undefined}>
          <Input
            required
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            className="tabular max-w-40"
            value={totpCode}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          />
        </Field>
        <Button type="submit" variant="outline" busy={save.busy}>
          {t('people.new_codes')}
        </Button>
      </form>
    </Section>
  );
}

/** Moving to another phone. The old authenticator or a recovery code proves who is asking. */
function NewAuthenticator({ onCodes }: { onCodes(codes: string[]): void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <Section title={t('staff.new_authenticator')} hint={t('people.authenticator_hint')}>
      {open ? (
        <ReplaceForm onCodes={onCodes} />
      ) : (
        <Button variant="outline" onClick={() => setOpen(true)}>
          {t('people.change_authenticator')}
        </Button>
      )}
    </Section>
  );
}

function ReplaceForm({ onCodes }: { onCodes(codes: string[]): void }) {
  const { t } = useI18n();
  const { session } = useSession();
  const secret = useTotpSecret();
  const [second, setSecond] = useState('');
  const [totpCode, setCode] = useState('');
  const save = useAction<{ recoveryCodes: string[] }>({ refresh: [['my-sessions']], success: null, quiet: true, onDone: (r) => onCodes(r.recoveryCodes) });
  const failed = (code: string) => save.error instanceof ApiFailure && save.error.code === code;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.run({ path: '/v1/me/authenticator', body: { second: second.trim(), totpSecret: secret, totpCode } });
  };
  return (
    <form onSubmit={submit} className="grid max-w-xl gap-5">
      {save.error && !failed('bad_totp') && !failed('bad_second_factor') ? <Failed error={save.error} /> : null}
      <Field label={t('people.old_code')} hint={t('staff.code_hint')} error={failed('bad_second_factor') ? t('error.bad_second_factor') : undefined}>
        <Input autoComplete="off" required maxLength={20} value={second} onChange={(e) => setSecond(e.target.value)} />
      </Field>
      <Authenticator
        handle={session?.user?.name ?? ''}
        salon={session?.salon ?? ''}
        secret={secret}
        code={totpCode}
        onCode={setCode}
        error={failed('bad_totp') ? t('error.bad_totp') : undefined}
      />
      <Button type="submit" busy={save.busy}>
        {t('staff.connect_authenticator')}
      </Button>
    </form>
  );
}
