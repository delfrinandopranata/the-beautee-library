import { useState } from 'react';
import { PageHeader } from '@/components/chrome';
import { MerchantQr } from '@/components/merchant-qr';
import { asTyped, Button, Facts, Field, Input, Loaded, Note, Textarea } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { useUnsaved } from '@/lib/unsaved';
import { useAction } from '@/lib/use-action';
import { ScanButton } from '../stock/scan.tsx';
import { onSubmit, percent, toBps, useMoneyKeys, useOutletPath, useOutletQuery } from '../till/data.ts';

interface Settings {
  serviceBps: number;
  qrisPayload: string;
  qrisName: string;
  bankDetails: string;
  version: number;
  taxBps: number;
  taxInclusive: boolean;
  /** Always off today: a person checks every payment. */
  automaticPayments: boolean;
}

/** The merchant's name inside a QRIS text, which is a row of fields: two digits of name, two of length, then the value. */
function merchantName(qris: string): string {
  for (let at = 0; at + 4 <= qris.length; ) {
    const size = Number(qris.slice(at + 2, at + 4));
    if (!Number.isInteger(size)) break;
    if (qris.slice(at, at + 2) === '59') return qris.slice(at + 4, at + 4 + size).trim();
    at += 4 + size;
  }
  return '';
}

export default function TillSettings() {
  const { t } = useI18n();
  const { can } = useSession();
  const query = useOutletQuery<Settings>('finance-settings');
  return (
    <>
      <PageHeader title={t('fin.till_settings')} description={t('fin.till_settings_lead')} />
      <Loaded query={query}>{(d) => (can('branch.manage') ? <Form key={d.version} settings={d} /> : <Summary settings={d} />)}</Loaded>
    </>
  );
}

function Conditions({ settings: s }: { settings: Settings }) {
  const { t, number } = useI18n();
  return (
    <>
      <Note>{t(s.taxBps === 0 ? 'fin.tax_none' : s.taxInclusive ? 'fin.tax_inclusive' : 'fin.tax_exclusive', { rate: percent(s.taxBps, number) })}</Note>
      {!s.automaticPayments && <Note title={t('system.payments_off')}>{t('system.payments_off_hint')}</Note>}
    </>
  );
}

/** For someone who checks payments but does not set how clients pay. */
function Summary({ settings: s }: { settings: Settings }) {
  const { t, number } = useI18n();
  return (
    <div className="grid max-w-2xl gap-6">
      <Conditions settings={s} />
      <Facts
        items={[
          { key: 'service', label: t('fin.service_charge_short'), value: s.serviceBps ? percent(s.serviceBps, number) : t('common.none') },
          { key: 'bank', label: t('fin.bank_details'), value: <span className="whitespace-pre-line">{s.bankDetails || t('fin.not_set')}</span> },
          { key: 'qris', label: 'QRIS', value: s.qrisPayload ? s.qrisName || t('fin.qris_below') : t('fin.not_set') },
        ]}
      />
      {s.qrisPayload && (
        <div className="justify-self-start">
          <MerchantQr payload={s.qrisPayload} name={s.qrisName} />
        </div>
      )}
      <p className="text-muted-foreground">{t('fin.till_settings_who')}</p>
    </div>
  );
}

function Form({ settings: s }: { settings: Settings }) {
  const { t, locale } = useI18n();
  const at = useOutletPath();
  const [rate, setRate] = useState(() => new Intl.NumberFormat(locale === 'id' ? 'id-ID' : 'en-ID', { useGrouping: false }).format(s.serviceBps / 100));
  const [payload, setPayload] = useState(s.qrisPayload);
  const [name, setName] = useState(s.qrisName);
  const [bank, setBank] = useState(s.bankDetails);
  const save = useAction({ refresh: useMoneyKeys() });
  const bps = toBps(rate);
  useUnsaved(bps !== s.serviceBps || payload.trim() !== s.qrisPayload || name.trim() !== s.qrisName || bank.trim() !== s.bankDetails);
  return (
    <form
      className="grid max-w-2xl gap-6"
      onSubmit={onSubmit(() =>
        save.run({
          method: 'PUT',
          path: at('finance-settings'),
          body: { serviceBps: bps, qrisPayload: payload.trim(), qrisName: name.trim(), bankDetails: bank.trim(), version: s.version },
        }),
      )}
    >
      <Conditions settings={s} />
      <Field
        label={t('fin.service_charge')}
        hint={t(s.taxInclusive ? 'fin.service_charge_inside' : 'fin.service_charge_hint')}
        error={bps === null || bps > 3000 ? t('fin.service_charge_bad') : undefined}
      >
        <Input inputMode="decimal" className="max-w-32" value={rate} onChange={(e) => setRate(e.target.value)} />
      </Field>
      <div className="grid gap-3">
        <Field label={t('fin.qris_text')} hint={t('fin.qris_text_hint')}>
          <Textarea rows={4} maxLength={600} {...asTyped} className="break-all font-mono" value={payload} onChange={(e) => setPayload(e.target.value)} />
        </Field>
        <ScanButton
          what="qr"
          className="justify-self-start"
          onCode={(code) => {
            setPayload(code);
            setName((was) => merchantName(code) || was);
          }}
        />
      </div>
      <Field label={t('fin.qris_name')} hint={t('fin.qris_name_hint')} optional>
        <Input maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label={t('fin.bank_details')} hint={t('fin.bank_details_hint')} optional>
        <Textarea maxLength={300} value={bank} onChange={(e) => setBank(e.target.value)} />
      </Field>
      <div>
        <Button type="submit" busy={save.busy} disabled={bps === null || bps > 3000}>
          {t('common.save')}
        </Button>
      </div>
    </form>
  );
}
