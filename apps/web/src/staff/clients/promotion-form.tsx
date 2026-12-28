import { useQuery } from '@tanstack/react-query';
import { dayBounds, toLocal } from '@tbl/domain';
import { type FormEvent, useId, useState } from 'react';
import { Button, Checkbox, Choices, Field, Input, Loading, MoneyInput, Note, PartFailed, Sheet, Table } from '@/components/ui';
import { ask } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { useDeskCatalog } from '../floor/data.ts';
import { NumberInput, useToday } from '../stock/parts.tsx';
import { clock, toMinute, useSettled } from './campaign-form.tsx';
import { useOutlet } from './data.ts';
import type { Promo } from './promotions.tsx';

export const DAYS = [1, 2, 3, 4, 5, 6, 0] as const;

/** A copy takes over the terms of an earlier code. It gets a code and dates of its own. */
export function PromotionForm({ promo: p, copy = false, onClose }: { promo: Promo | null; copy?: boolean; onClose(): void }) {
  const { t, pick, localDate } = useI18n();
  const { branch, at } = useOutlet();
  const form = useId();
  const today = useToday();
  const zone = branch.timeZone;
  const services = useDeskCatalog();
  const [code, setCode] = useState(copy ? '' : (p?.code ?? ''));
  const [nameId, setNameId] = useState(p?.name.id ?? '');
  const [nameEn, setNameEn] = useState(p?.name.en ?? '');
  const [type, setType] = useState<Promo['type']>(p?.type ?? 'percent');
  const [percent, setPercent] = useState<number | null>(p?.type === 'percent' ? Math.round(p.value / 100) : 10);
  const [amount, setAmount] = useState<number | null>(p?.type === 'fixed' ? p.value : null);
  const [cap, setCap] = useState<number | null>(p?.cap ?? null);
  const [minSpend, setMinSpend] = useState<number | null>(p?.minSpend || null);
  const [from, setFrom] = useState(p && !copy ? toLocal(p.startsAt, zone).date : today);
  const [to, setTo] = useState(p && !copy ? toLocal(p.endsAt - 1, zone).date : '');
  const [picked, setPicked] = useState<string[] | null>(p?.serviceIds ?? null);
  const [weekdays, setWeekdays] = useState<number[]>(p?.weekdays ?? [...DAYS]);
  const [hours, setHours] = useState<{ from: string; to: string } | null>(
    p?.minuteFrom != null && p.minuteTo != null ? { from: clock(p.minuteFrom), to: clock(p.minuteTo) } : null,
  );
  const [maxUses, setMaxUses] = useState<number | null>(p?.maxUses ?? null);
  const [perClient, setPerClient] = useState<number | null>(p ? p.perClient : 1);
  const [stackable, setStackable] = useState(p?.stackable ?? false);
  const value = type === 'percent' ? (percent ?? 0) * 100 : (amount ?? 0);
  // Without this, a code meant for some services would be saved for all of them.
  const noService = picked?.length === 0;
  const tooMuch = type === 'percent' && value > 10_000;
  const save = useAction({ refresh: [['promotions', branch.id]], success: 'crm.code_saved', onDone: onClose });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.run({
      method: p && !copy ? 'PUT' : 'POST',
      path: at(p && !copy ? `promotions/${p.id}` : 'promotions'),
      body: {
        code: code.trim().toUpperCase(),
        nameId: nameId.trim(),
        nameEn: nameEn.trim(),
        type,
        value,
        cap: type === 'percent' ? cap : null,
        minSpend: minSpend ?? 0,
        priority: p?.priority ?? 100,
        stackable,
        serviceIds: picked,
        weekdays,
        minuteFrom: hours ? toMinute(hours.from) : null,
        minuteTo: hours ? toMinute(hours.to) : null,
        startsAt: dayBounds(from, zone).start,
        endsAt: dayBounds(to, zone).end,
        maxUses,
        perClient,
      },
    });
  };
  return (
    <Sheet
      open
      wide
      onOpenChange={(o) => !o && onClose()}
      title={t(p && !copy ? 'crm.code_edit' : 'crm.code_new')}
      description={t('crm.code_form_hint')}
      footer={
        <Button type="submit" form={form} busy={save.busy} disabled={!value || tooMuch || !weekdays.length || noService}>
          {t('crm.code_save')}
        </Button>
      }
    >
      <form id={form} onSubmit={submit} className="grid grid-cols-[minmax(0,1fr)] gap-6">
        <Field label={t('crm.code')} hint={t('crm.code_hint')}>
          <Input
            required
            pattern="[A-Za-z0-9]{3,20}"
            title={t('crm.code_hint')}
            maxLength={20}
            autoComplete="off"
            autoCapitalize="characters"
            className="uppercase"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('crm.code_name_id')}>
            <Input required lang="id" maxLength={80} value={nameId} onChange={(e) => setNameId(e.target.value)} />
          </Field>
          <Field label={t('crm.code_name_en')}>
            <Input required lang="en" maxLength={80} value={nameEn} onChange={(e) => setNameEn(e.target.value)} />
          </Field>
        </div>
        <fieldset className="grid gap-4">
          <legend className="mb-2 font-bold">{t('crm.discount')}</legend>
          <Choices
            layout="chips"
            label={t('crm.discount')}
            value={type}
            onValue={(v) => setType(v)}
            options={[
              { value: 'percent', label: t('crm.discount_percent') },
              { value: 'fixed', label: t('crm.discount_fixed') },
            ]}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            {type === 'percent' ? (
              <>
                <Field label={t('crm.discount_size')} error={tooMuch ? t('error.promo_percent') : undefined}>
                  <NumberInput required value={percent} onValue={setPercent} unit="%" />
                </Field>
                <Field label={t('crm.discount_cap')} optional>
                  <MoneyInput value={cap} onValue={(v) => setCap(v || null)} />
                </Field>
              </>
            ) : (
              <Field label={t('crm.discount_size')}>
                <MoneyInput required value={amount} onValue={setAmount} />
              </Field>
            )}
            <Field label={t('crm.min_spend')} optional>
              <MoneyInput value={minSpend} onValue={setMinSpend} />
            </Field>
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('crm.first_day')}>
            <Input type="date" required value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label={t('crm.last_day')}>
            <Input type="date" required min={from} value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
          <Field label={t('crm.max_uses')} hint={t('crm.max_uses_hint')} optional>
            <NumberInput value={maxUses} onValue={(v) => setMaxUses(v || null)} />
          </Field>
          <Field label={t('crm.per_client')} optional>
            <NumberInput value={perClient} onValue={(v) => setPerClient(v || null)} />
          </Field>
        </div>
        <fieldset>
          <legend className="mb-1 font-bold">{t('crm.on_days')}</legend>
          <div className="flex flex-wrap gap-x-5">
            {DAYS.map((d) => (
              <Checkbox
                key={d}
                // 4 January 2026 was a Sunday.
                label={localDate(`2026-01-${String(4 + d).padStart(2, '0')}`, 'weekday')}
                checked={weekdays.includes(d)}
                onCheckedChange={(on) => setWeekdays((w) => (on ? [...w, d] : w.filter((x) => x !== d)))}
              />
            ))}
          </div>
          <Checkbox label={t('crm.only_hours')} checked={hours !== null} onCheckedChange={(on) => setHours(on ? { from: '10:00', to: '14:00' } : null)} />
          {hours && (
            <div className="flex flex-wrap gap-4">
              <Field label={t('crm.hour_from')}>
                <Input type="time" required value={hours.from} onChange={(e) => setHours({ ...hours, from: e.target.value })} />
              </Field>
              <Field label={t('crm.hour_to')}>
                <Input type="time" required value={hours.to} onChange={(e) => setHours({ ...hours, to: e.target.value })} />
              </Field>
            </div>
          )}
        </fieldset>
        <fieldset>
          <legend className="mb-1 font-bold">{t('crm.for_services')}</legend>
          <Checkbox label={t('crm.all_services')} checked={picked === null} onCheckedChange={(on) => setPicked(on ? null : [])} />
          {picked !== null && (
            <div className="grid gap-x-5 border-l border-border pl-4 sm:grid-cols-2">
              {services.data?.services.map((s) => (
                <Checkbox
                  key={s.id}
                  label={pick(s.name)}
                  checked={picked.includes(s.id)}
                  onCheckedChange={(on) => setPicked((x) => (on ? [...(x ?? []), s.id] : (x ?? []).filter((y) => y !== s.id)))}
                />
              ))}
              <PartFailed className="sm:col-span-2" query={services} part={t('desk.services')} />
              {services.data && noService && <p className="text-muted-foreground sm:col-span-2">{t('crm.pick_service')}</p>}
            </div>
          )}
        </fieldset>
        <Checkbox label={t('crm.stackable')} hint={t('crm.stackable_hint')} checked={stackable} onCheckedChange={(on) => setStackable(on === true)} />
        {value > 0 && !tooMuch && !noService && <Contribution type={type} value={value} cap={type === 'percent' ? cap : null} serviceIds={picked} />}
      </form>
    </Sheet>
  );
}

interface PreviewItem {
  id: string;
  name: Bilingual;
  price: number;
  discount: number;
  net: number;
  contribution: number | null;
}

function Contribution(terms: { type: Promo['type']; value: number; cap: number | null; serviceIds: string[] | null }) {
  const { t, pick, money } = useI18n();
  const { branch, at } = useOutlet();
  const settled = useSettled(JSON.stringify(terms));
  const q = useQuery({
    queryKey: ['promo-preview', branch.id, settled],
    queryFn: () => ask<{ items: PreviewItem[]; days: number }>(at('promotions/preview'), JSON.parse(settled)),
  });
  if (!q.data) return q.error ? <PartFailed query={q} part={t('crm.preview')} /> : <Loading rows={1} />;
  const loss = q.data.items.filter((i) => i.contribution !== null && i.contribution < 0);
  return (
    <section>
      <h3>{t('crm.preview')}</h3>
      <p className="mb-3 text-muted-foreground">{t('crm.preview_hint', { days: q.data.days })}</p>
      {loss.length > 0 && (
        <Note tone="attention" className="mb-3">
          {t('crm.preview_loss', { names: loss.map((i) => pick(i.name)).join(', ') })}
        </Note>
      )}
      <Table
        caption={t('crm.preview')}
        head={[
          { key: 's', label: t('crm.service') },
          { key: 'p', label: t('crm.price'), align: 'right' },
          { key: 'd', label: t('crm.discount'), align: 'right' },
          { key: 'c', label: t('crm.left_over'), align: 'right' },
        ]}
      >
        {q.data.items.map((i) => (
          <tr key={i.id}>
            <th scope="row">{pick(i.name)}</th>
            <td className="tabular text-right">{money(i.price)}</td>
            <td className="tabular text-right">{money(i.discount)}</td>
            <td className="tabular text-right">{i.contribution === null ? t('crm.cost_unknown') : money(i.contribution)}</td>
          </tr>
        ))}
      </Table>
    </section>
  );
}
