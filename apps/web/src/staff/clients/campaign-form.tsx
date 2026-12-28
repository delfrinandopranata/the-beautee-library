import { useQuery } from '@tanstack/react-query';
import { toInstant, toLocal } from '@tbl/domain';
import { type FormEvent, useEffect, useId, useState } from 'react';
import { Button, Choices, Field, Input, Loaded, PartFailed, Select, Sheet, Textarea } from '@/components/ui';
import { ask, get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { useDeskCatalog } from '../floor/data.ts';
import { MOST_SHOWN } from '../shown.ts';
import { NumberInput } from '../stock/parts.tsx';
import { type Audience, AudienceView, type Campaign, type CampaignKind, type Segment } from './campaigns.tsx';
import { useOutlet, useTags } from './data.ts';
import type { Promo } from './promotions.tsx';

const KINDS: readonly CampaignKind[] = ['rebooking', 'missed_visit', 'offer'];
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const toMinute = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
export { clock };

/** A copy starts from an earlier campaign and is saved as a new one, which needs its own approval. */
export function CampaignForm({ campaign: from, copy = false, onClose }: { campaign: Campaign | null; copy?: boolean; onClose(): void }) {
  const c = copy ? null : from;
  const { t, pick } = useI18n();
  const { branch, at } = useOutlet();
  const form = useId();
  const services = useDeskCatalog();
  const tags = useTags();
  const promos = useQuery({ queryKey: ['promotions', branch.id, MOST_SHOWN], queryFn: () => get<{ items: Promo[] }>(at(`promotions?shown=${MOST_SHOWN}`)) });
  const local = c?.sendAt ? toLocal(c.sendAt, branch.timeZone) : null;
  const [name, setName] = useState(from?.name ?? '');
  const [kind, setKind] = useState<CampaignKind>(from?.kind ?? 'rebooking');
  const [messageId, setMessageId] = useState(from?.messageId ?? '');
  const [messageEn, setMessageEn] = useState(from?.messageEn ?? '');
  const [promotionId, setPromotion] = useState(from?.promotionId ?? '');
  const [segment, setSegment] = useState<Segment>(from?.segment ?? { seenWithin: null, notSeenFor: 60, minVisits: 1, serviceId: null, tag: '' });
  const [gap, setGap] = useState<number | null>(from?.minGapDays ?? 30);
  const [when, setWhen] = useState<'now' | 'later'>(local ? 'later' : 'now');
  const [date, setDate] = useState(local?.date ?? '');
  const [hour, setHour] = useState(local ? clock(local.minute) : '10:00');
  const asked = { kind, segment, minGapDays: gap || 1 };
  const settled = useSettled(JSON.stringify(asked));
  const audience = useQuery({ queryKey: ['audience', branch.id, settled], queryFn: () => ask<Audience>(at('campaigns/audience'), JSON.parse(settled)), staleTime: 0 });
  const save = useAction({ refresh: [['campaigns', branch.id]], success: 'crm.campaign_saved', onDone: onClose });
  const part = (change: Partial<Segment>) => setSegment((s) => ({ ...s, ...change }));
  const live = promos.data?.items.filter((p) => p.state === 'active') ?? [];
  // A code can end between two edits, and the list then no longer offers it.
  const gone = !!promotionId && !!promos.data && !live.some((p) => p.id === promotionId);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.run({
      method: c ? 'PUT' : 'POST',
      path: at(c ? `campaigns/${c.id}` : 'campaigns'),
      body: {
        ...asked,
        name: name.trim(),
        messageId: messageId.trim(),
        messageEn: messageEn.trim(),
        promotionId: gone ? null : promotionId || null,
        sendAt: when === 'later' && date ? toInstant(date, toMinute(hour), branch.timeZone) : null,
        ...(c ? { version: c.version } : {}),
      },
    });
  };
  return (
    <Sheet
      open
      wide
      onOpenChange={(o) => !o && onClose()}
      title={t(c ? 'crm.campaign_edit' : 'crm.campaign_new')}
      description={t('crm.campaign_form_hint')}
      footer={
        <Button type="submit" form={form} busy={save.busy}>
          {t('crm.campaign_save')}
        </Button>
      }
    >
      <form id={form} onSubmit={submit} className="grid grid-cols-[minmax(0,1fr)] gap-6">
        <Field label={t('crm.campaign_name')} hint={t('crm.campaign_name_hint')}>
          <Input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <fieldset>
          <legend className="mb-2 font-bold">{t('crm.campaign_about')}</legend>
          <Choices
            label={t('crm.campaign_about')}
            value={kind}
            onValue={(v) => setKind(v)}
            options={KINDS.map((x) => ({ value: x, label: t(`crm.campaign_kind.${x}`), hint: t(`crm.campaign_kind_hint.${x}`) }))}
          />
        </fieldset>
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-2 font-bold">{t('crm.segment')}</legend>
          <Field label={t('crm.seg_not_seen')} optional>
            <NumberInput value={segment.notSeenFor} onValue={(v) => part({ notSeenFor: v || null })} unit={t('crm.days')} />
          </Field>
          <Field label={t('crm.seg_seen')} optional>
            <NumberInput value={segment.seenWithin} onValue={(v) => part({ seenWithin: v || null })} unit={t('crm.days')} />
          </Field>
          <Field label={t('crm.seg_visits')}>
            <NumberInput value={segment.minVisits} onValue={(v) => part({ minVisits: v || 1 })} />
          </Field>
          <Field label={t('crm.seg_service')}>
            <Select value={segment.serviceId ?? ''} onChange={(e) => part({ serviceId: e.target.value || null })}>
              <option value="">{t('crm.any_service')}</option>
              {services.data?.services.map((s) => (
                <option key={s.id} value={s.id}>
                  {pick(s.name)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('crm.tag')}>
            <Select value={segment.tag} onChange={(e) => part({ tag: e.target.value })}>
              <option value="">{t('crm.any_tag')}</option>
              {tags.data?.items.map((x) => (
                <option key={x.tag} value={x.tag}>
                  {x.tag}
                </option>
              ))}
            </Select>
          </Field>
          <PartFailed className="sm:col-span-2" query={services} part={t('desk.services')} />
          <PartFailed className="sm:col-span-2" query={tags} part={t('crm.tags')} />
          <Field label={t('crm.seg_gap')} hint={t('crm.seg_gap_hint')}>
            <NumberInput value={gap} onValue={setGap} unit={t('crm.days')} />
          </Field>
        </fieldset>
        <section aria-live="polite" className="rounded-xl border border-border p-4">
          <h3 className="mb-2">{t('crm.audience')}</h3>
          <Loaded query={audience} rows={1}>
            {(a) => <AudienceView a={a} />}
          </Loaded>
        </section>
        <Field label={t('crm.message_id')} hint={t('crm.message_hint')}>
          <Textarea required lang="id" maxLength={400} value={messageId} onChange={(e) => setMessageId(e.target.value)} />
        </Field>
        <Field label={t('crm.message_en')}>
          <Textarea required lang="en" maxLength={400} value={messageEn} onChange={(e) => setMessageEn(e.target.value)} />
        </Field>
        <PartFailed query={promos} part={t('crm.attach_code')} />
        <Field label={t('crm.attach_code')} hint={gone ? t('crm.code_gone', { code: from?.code ?? '' }) : promos.data && !live.length ? t('crm.no_live_code') : undefined}>
          <Select value={gone ? '' : promotionId} onChange={(e) => setPromotion(e.target.value)} disabled={!live.length}>
            <option value="">{t('crm.no_code')}</option>
            {live.map((p) => (
              <option key={p.id} value={p.id}>
                {p.code}, {pick(p.name)}
              </option>
            ))}
          </Select>
        </Field>
        <fieldset className="grid gap-3">
          <legend className="mb-2 font-bold">{t('crm.when_send')}</legend>
          <Choices
            layout="chips"
            label={t('crm.when_send')}
            value={when}
            onValue={(v) => setWhen(v)}
            options={[
              { value: 'now', label: t('crm.when_now') },
              { value: 'later', label: t('crm.when_later') },
            ]}
          />
          {when === 'later' && (
            <div className="flex flex-wrap gap-4">
              <Field label={t('common.date')}>
                <Input type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
              </Field>
              <Field label={t('common.time')}>
                <Input type="time" required value={hour} onChange={(e) => setHour(e.target.value)} />
              </Field>
            </div>
          )}
        </fieldset>
      </form>
    </Sheet>
  );
}

/** The value after a short pause, so typing does not ask the server for every key. */
export function useSettled<T>(value: T, ms = 500): T {
  const [settled, set] = useState(value);
  useEffect(() => {
    const wait = setTimeout(() => set(value), ms);
    return () => clearTimeout(wait);
  }, [value, ms]);
  return settled;
}
