import qrcode from 'qrcode-generator';
import { useMemo, useState } from 'react';
import { Button, Checkbox, Field, Input, Note } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { newTotpSecret, passwordProblem, totpUri } from '@/lib/password';

export function PasswordFields({ value, onValue, handle, show }: { value: string; onValue(v: string): void; handle: string; show: boolean }) {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);
  const problem = passwordProblem(value, handle);
  return (
    <Field label={t('staff.password_new')} hint={t('staff.password_hint')} error={show && problem ? t(`staff.password_${problem}`) : undefined}>
      <Input type={visible ? 'text' : 'password'} autoComplete="new-password" required value={value} onChange={(e) => onValue(e.target.value)} />
      <Checkbox label={t('staff.password_show')} checked={visible} onCheckedChange={(v) => setVisible(v === true)} />
    </Field>
  );
}

/** QR code with a text key for people who set up the authenticator on the same phone. */
export function Authenticator({
  handle,
  salon,
  secret,
  code,
  onCode,
  error,
}: {
  handle: string;
  salon: string;
  secret: string;
  code: string;
  onCode(v: string): void;
  error?: string | undefined;
}) {
  const { t } = useI18n();
  const uri = totpUri(secret, handle || 'team', salon || 'The Beautee Library');
  const path = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(uri);
    qr.make();
    const n = qr.getModuleCount();
    let d = '';
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
    return { d, size: n + 8 };
  }, [uri]);
  return (
    <fieldset className="grid gap-4 rounded-xl border border-border bg-card p-5">
      <legend className="sr-only">{t('staff.authenticator')}</legend>
      <h2>{t('staff.authenticator')}</h2>
      <p>{t('staff.authenticator_hint')}</p>
      <svg
        role="img"
        aria-label={t('staff.authenticator_qr')}
        viewBox={`0 0 ${path.size} ${path.size}`}
        className="w-52 max-w-full rounded-lg bg-white"
        shapeRendering="crispEdges"
      >
        <path d={path.d} fill="#2c2024" />
      </svg>
      <div>
        <p className="font-bold">{t('staff.authenticator_key')}</p>
        <code className="block select-all break-all rounded-md bg-muted px-3 py-2">{secret.replace(/(.{4})/g, '$1 ').trim()}</code>
        <a className="mt-2 inline-flex min-h-11 items-center underline underline-offset-4" href={uri}>
          {t('staff.authenticator_open')}
        </a>
      </div>
      <Field label={t('staff.code')} error={error}>
        <Input
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          required
          value={code}
          onChange={(e) => onCode(e.target.value.replace(/\D/g, ''))}
          className="tabular max-w-40 text-xl tracking-[0.2em]"
        />
      </Field>
    </fieldset>
  );
}
export const useTotpSecret = () => useState(newTotpSecret)[0];

/** Shown once. Continuing needs a deliberate tick because the codes cannot be shown again. */
export function RecoveryCodes({ codes, onDone, action }: { codes: string[]; onDone(): void; action?: string }) {
  const { t } = useI18n();
  const [kept, setKept] = useState(false);
  return (
    <div className="grid gap-4">
      <Note tone="attention">{t('staff.recovery_hint')}</Note>
      <ul className="tabular grid grid-cols-2 gap-2 rounded-xl border border-border bg-card p-5 font-bold">
        {codes.map((c) => (
          <li key={c} className="select-all">
            {c}
          </li>
        ))}
      </ul>
      <div className="no-print">
        <Button variant="outline" onClick={() => print()}>
          {t('staff.recovery_print')}
        </Button>
      </div>
      <Checkbox className="no-print" label={t('staff.recovery_kept')} checked={kept} onCheckedChange={(v) => setKept(v === true)} />
      <Button className="no-print" disabled={!kept} onClick={onDone}>
        {action ?? t('staff.go_to_workspace')}
      </Button>
    </div>
  );
}
