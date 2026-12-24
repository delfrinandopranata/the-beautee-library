import { CURRENCIES, type Currency, formatMoney } from '@tbl/domain';
import { type ReactNode, useState } from 'react';
import { Button, Choices, Field, Input, Note, Select, Textarea } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { place, ZONES } from '@/lib/zones';
import { NumberInput } from '../stock/parts.tsx';
import { toBps } from '../till/data.ts';
import { type Outlet, type OutletValues, onSubmit, useOutletKeys } from './data.ts';
import { useOutside } from './outside.tsx';

const Pair = ({ children }: { children: ReactNode }) => <div className="grid gap-5 sm:grid-cols-2">{children}</div>;

/** Contact details or booking rules. Both edit the same record, so each saves the other half unchanged. */
export function Details({ outlet: o, part }: { outlet: Outlet; part: 'details' | 'booking' }) {
  const { t } = useI18n();
  const b = useBranch();
  const outside = useOutside(`/v1/branches/${b.id}/settings`, 'settings.outside_horizon');
  return (
    <div className="grid max-w-2xl gap-10">
      {/* A saved or newer version fills the form again. What was said about the visits stays below it. */}
      <Values key={o.settings.version} outlet={o} part={part} busy={outside.busy} onSave={outside.save} />
      {outside.view}
      {part === 'details' && <Zone outlet={o} />}
      {part === 'details' && <Money />}
      <p className="sr-only" role="status">
        {outside.busy ? t('common.loading') : ''}
      </p>
    </div>
  );
}

function Values({ outlet: o, part, busy, onSave }: { outlet: Outlet; part: 'details' | 'booking'; busy: boolean; onSave(v: OutletValues): void }) {
  const [v, setV] = useState<OutletValues>(o.settings);
  const set = (patch: Partial<OutletValues>) => setV((x) => ({ ...x, ...patch }));
  return part === 'details' ? <Contact v={v} set={set} busy={busy} onSave={() => onSave(v)} /> : <Booking v={v} set={set} busy={busy} onSave={onSave} />;
}

interface Part {
  v: OutletValues;
  set(patch: Partial<OutletValues>): void;
  busy: boolean;
}

function Contact({ v, set, busy, onSave }: Part & { onSave(): void }) {
  const { t } = useI18n();
  const bind = (k: 'name' | 'address' | 'city' | 'mapUrl' | 'phone' | 'whatsapp' | 'email' | 'directionsId' | 'directionsEn' | 'accessId' | 'accessEn') => ({
    value: v[k],
    onChange: (e: { target: { value: string } }) => set({ [k]: e.target.value }),
  });
  return (
    <form className="grid gap-5" onSubmit={onSubmit(onSave)}>
      <h2>{t('settings.contact')}</h2>
      <Field label={t('settings.outlet_name')}>
        <Input required maxLength={80} {...bind('name')} />
      </Field>
      <Field label={t('settings.address')}>
        <Textarea maxLength={300} autoComplete="street-address" {...bind('address')} />
      </Field>
      <Pair>
        <Field label={t('settings.city')} optional>
          <Input maxLength={80} {...bind('city')} />
        </Field>
        <Field label={t('settings.map')} hint={t('settings.map_hint')} optional>
          <Input type="url" pattern="https://.*" maxLength={500} {...bind('mapUrl')} />
        </Field>
        <Field label="WhatsApp" hint={t('settings.whatsapp_hint')} optional>
          <Input type="tel" pattern="\+?[0-9]{8,15}" {...bind('whatsapp')} />
        </Field>
        <Field label={t('common.phone')} optional>
          <Input type="tel" maxLength={30} {...bind('phone')} />
        </Field>
      </Pair>
      <Field label={t('common.email')} optional>
        <Input type="email" maxLength={120} {...bind('email')} />
      </Field>
      <h2 className="mt-4">{t('settings.arriving')}</h2>
      <Pair>
        <Field label={t('settings.directions_id')} optional>
          <Textarea lang="id" maxLength={1000} {...bind('directionsId')} />
        </Field>
        <Field label={t('settings.directions_en')} optional>
          <Textarea lang="en" maxLength={1000} {...bind('directionsEn')} />
        </Field>
        <Field label={t('settings.access_id')} hint={t('settings.access_hint')} optional>
          <Textarea lang="id" maxLength={1000} {...bind('accessId')} />
        </Field>
        <Field label={t('settings.access_en')} hint={t('settings.access_hint')} optional>
          <Textarea lang="en" maxLength={1000} {...bind('accessEn')} />
        </Field>
      </Pair>
      <Button type="submit" className="justify-self-start" busy={busy}>
        {t('settings.save_details')}
      </Button>
    </form>
  );
}

function Booking({ v, set, busy, onSave }: Part & { onSave(v: OutletValues): void }) {
  const { t, locale } = useI18n();
  const [rate, setRate] = useState(() => new Intl.NumberFormat(locale === 'id' ? 'id-ID' : 'en-ID', { useGrouping: false }).format(v.taxBps / 100));
  // Kept apart so a field can be empty while someone types.
  const [n, setN] = useState<Record<'lead' | 'horizon' | 'gap' | 'hold', number | null>>({
    lead: Math.round(v.leadMinutes / 60),
    horizon: v.horizonDays,
    gap: v.transitionMinutes,
    hold: Math.round(v.holdSeconds / 60),
  });
  const bps = toBps(rate);
  const taxWrong = bps === null || bps > 5000;
  const between = (x: number | null, min: number, max: number) => (x === null || x < min || x > max ? t('settings.between', { min, max }) : undefined);
  const wrong = { lead: between(n.lead, 0, 336), horizon: between(n.horizon, 1, 365), gap: between(n.gap, 0, 120), hold: between(n.hold, 1, 30) };
  const number = (k: keyof typeof n) => ({ value: n[k], onValue: (x: number | null) => setN((c) => ({ ...c, [k]: x })) });
  return (
    <form
      className="grid gap-5"
      onSubmit={onSubmit(() => {
        if (taxWrong || n.lead === null || n.horizon === null || n.gap === null || n.hold === null || Object.values(wrong).some(Boolean)) return;
        onSave({ ...v, taxBps: bps, leadMinutes: n.lead * 60, horizonDays: n.horizon, transitionMinutes: n.gap, holdSeconds: n.hold * 60 });
      })}
    >
      <h2>{t('settings.when_book')}</h2>
      <Field label={t('settings.lead')} hint={t('settings.lead_hint')} error={wrong.lead}>
        <NumberInput unit={t('settings.hours_unit')} {...number('lead')} />
      </Field>
      <Field label={t('settings.horizon')} hint={t('settings.horizon_hint')} error={wrong.horizon}>
        <NumberInput unit={t('settings.days_unit')} {...number('horizon')} />
      </Field>
      <Field label={t('settings.slot')} hint={t('settings.slot_hint')}>
        <Select className="max-w-48" value={v.slotMinutes} onChange={(e) => set({ slotMinutes: Number(e.target.value) })}>
          {[5, 10, 15, 20, 30, 60].map((m) => (
            <option key={m} value={m}>
              {t('common.minutes', { n: m })}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={t('settings.gap')} hint={t('settings.gap_hint')} error={wrong.gap}>
        <NumberInput unit={t('settings.minutes_unit')} {...number('gap')} />
      </Field>
      <Field label={t('settings.hold')} hint={t('settings.hold_hint')} error={wrong.hold}>
        <NumberInput unit={t('settings.minutes_unit')} {...number('hold')} />
      </Field>
      <h2 className="mt-4">{t('settings.tax')}</h2>
      <Note>{t('settings.tax_note')}</Note>
      <Field label={t('settings.tax_rate')} error={taxWrong ? t('settings.tax_bad') : undefined}>
        <Input inputMode="decimal" className="max-w-32" value={rate} onChange={(e) => setRate(e.target.value)} />
      </Field>
      {bps !== 0 && (
        <Choices
          label={t('settings.tax_how')}
          value={v.taxInclusive ? 'in' : 'out'}
          onValue={(x) => set({ taxInclusive: x === 'in' })}
          options={[
            { value: 'in', label: t('settings.tax_in') },
            { value: 'out', label: t('settings.tax_out') },
          ]}
        />
      )}
      <h2 className="mt-4">{t('settings.receipt')}</h2>
      <Pair>
        <Field label={t('settings.footer_id')} optional>
          <Textarea lang="id" maxLength={300} value={v.receiptFooterId} onChange={(e) => set({ receiptFooterId: e.target.value })} />
        </Field>
        <Field label={t('settings.footer_en')} optional>
          <Textarea lang="en" maxLength={300} value={v.receiptFooterEn} onChange={(e) => set({ receiptFooterEn: e.target.value })} />
        </Field>
      </Pair>
      <Button type="submit" className="justify-self-start" busy={busy}>
        {t('settings.save_booking')}
      </Button>
    </form>
  );
}

function Zone({ outlet: o }: { outlet: Outlet }) {
  const { t, zone } = useI18n();
  const b = useBranch();
  const [picked, setPicked] = useState(o.timeZone);
  const save = useAction({ refresh: useOutletKeys() });
  const zones = ZONES.includes(o.timeZone) ? ZONES : [o.timeZone, ...ZONES];
  return (
    <form
      className="grid gap-4 border-t border-border pt-8"
      onSubmit={onSubmit(() => save.run({ method: 'PUT', path: `/v1/branches/${b.id}/time-zone`, body: { timeZone: picked } }))}
    >
      <Field label={t('staff.time_zone')} hint={t('settings.zone_hint')}>
        <Select className="max-w-xs" value={picked} onChange={(e) => setPicked(e.target.value)}>
          {zones.map((z) => (
            <option key={z} value={z}>
              {zone(z)} ({place(z)})
            </option>
          ))}
        </Select>
      </Field>
      <Button type="submit" variant="outline" className="justify-self-start" busy={save.busy} disabled={picked === o.timeZone}>
        {t('settings.save_zone')}
      </Button>
    </form>
  );
}

/** One currency for the salon. The session tells every screen, so it is read again after a change. */
function Money() {
  const { t, currency } = useI18n();
  const { session } = useSession();
  // Only a choice that differs is kept here. The form is built again while a save is read back, and must then follow the stored currency.
  const [choice, setChoice] = useState<Currency | null>(null);
  const picked = choice ?? currency;
  const save = useAction({ refresh: [...useOutletKeys(), ['session'], ['menu'], ['catalog']] });
  const owner = session?.user?.kind === 'staff' && session.user.owner;
  return (
    <form className="grid gap-4 border-t border-border pt-8" onSubmit={onSubmit(() => save.run({ method: 'PUT', path: '/v1/currency', body: { currency: picked } }))}>
      <Field label={t('settings.currency')} hint={owner ? t('settings.currency_hint') : t('settings.currency_owner')}>
        <Select className="max-w-xs" value={picked} disabled={!owner} onChange={(e) => setChoice(e.target.value as Currency)}>
          {(Object.keys(CURRENCIES) as Currency[]).map((c) => (
            <option key={c} value={c}>
              {t(`settings.currency_${c}`)}
            </option>
          ))}
        </Select>
      </Field>
      {picked !== currency && <Note>{t('settings.currency_keeps', { after: formatMoney(50 * 10 ** CURRENCIES[picked].decimals, picked) })}</Note>}
      {owner && (
        <Button type="submit" variant="outline" className="justify-self-start" busy={save.busy} disabled={picked === currency}>
          {t('settings.save_currency')}
        </Button>
      )}
    </form>
  );
}
