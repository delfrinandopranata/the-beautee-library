import { useQuery } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button, Choices, Field, Input, Loading, MoneyInput, PartFailed, Select, Sheet, Textarea, type Tone } from '@/components/ui';
import { get } from '@/lib/api';
import { type Bilingual, useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import type { Offer } from '@/site/care/data';
import { OfferLine } from '@/site/care/sections';
import { carePath, useCareAction, type Work, workKey } from './data.ts';
import { Lines, Section } from './parts.tsx';

interface Extras {
  discounts: boolean;
  products: { id: string; name: string; unit: 'ml' | 'g' | 'pc' }[];
  services: {
    id: string;
    name: Bilingual;
    priceType: 'fixed' | 'from' | 'range' | 'consultation';
    priceMin: number;
    minutes: number;
    options: { id: string; groupKey: string | null; required: boolean; name: Bilingual; priceDelta: number; minutesDelta: number }[];
  }[];
}
const TONE: Record<Offer['state'], Tone> = { proposed: 'attention', accepted: 'success', declined: 'neutral', superseded: 'neutral' };

export function OfferPanel({ w }: { w: Work }) {
  const { t, pick, priceRange } = useI18n();
  const b = useBranch();
  const [adding, setAdding] = useState(false);
  const back = useCareAction({ success: 'care.offer.withdrawn' });
  const open = w.state === 'arrived' || w.state === 'in_service';
  return (
    <Section
      title={t('care.price.title')}
      hint={t('care.price.hint')}
      action={
        open && (
          <Button variant="outline" onClick={() => setAdding(true)}>
            <Plus aria-hidden /> {t('care.offer.make')}
          </Button>
        )
      }
    >
      <Lines label={t('care.price.title')}>
        {w.items.map((i) => (
          <li key={i.id} className="flex flex-wrap justify-between gap-x-4 gap-y-1 px-4 py-3">
            <span>
              {pick(i.title)}
              {i.options.some((o) => o.chosen) && (
                <span className="block text-sm text-muted-foreground">
                  {i.options
                    .filter((o) => o.chosen)
                    .map((o) => pick(o.name))
                    .join(', ')}
                </span>
              )}
            </span>
            <span className="tabular font-bold">{priceRange(i.price, i.priceMax)}</span>
          </li>
        ))}
        <li className="flex justify-between gap-4 bg-secondary px-4 py-3 font-bold">
          <span>{t(w.price.state === 'estimate' ? 'care.price.estimate' : 'common.total')}</span>
          <span className="tabular">{priceRange(w.price.total, w.price.max)}</span>
        </li>
        {w.changes.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <OfferLine offer={c} />
            <span className="flex flex-wrap items-center gap-2">
              <Badge tone={TONE[c.state]}>{t(`care.offer.${c.state}`)}</Badge>
              {c.state === 'proposed' && (
                <Button variant="outline" disabled={back.busy} onClick={() => back.run({ path: `${carePath(b.id, w.id)}/changes/${c.id}/withdraw` })}>
                  {t('care.offer.withdraw')}
                </Button>
              )}
            </span>
          </li>
        ))}
      </Lines>
      {adding && <Make w={w} onClose={() => setAdding(false)} />}
    </Section>
  );
}

type Kind = 'option' | 'service' | 'price';

function Make({ w, onClose }: { w: Work; onClose(): void }) {
  const { t, pick, money } = useI18n();
  const b = useBranch();
  const items = w.items.filter((i) => i.mine || w.supervisor);
  const first = items.find((i) => i.priceType !== 'fixed') ?? items[0];
  const options = items.flatMap((i) => i.options.filter((o) => !o.chosen).map((o) => ({ ...o, item: i })));
  const kinds: Kind[] = [...(options.length ? (['option'] as const) : []), 'service', ...(items.length ? (['price'] as const) : [])];
  const [kind, setKind] = useState<Kind>(first && first.priceType !== 'fixed' ? 'price' : (kinds[0] ?? 'service'));
  const [option, setOption] = useState<string | null>(null);
  const [serviceId, setService] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [itemId, setItem] = useState(first?.id ?? '');
  const [price, setPrice] = useState<number | null>(first?.price ?? null);
  const [minutes, setMinutes] = useState('0');
  const [materials, setMaterials] = useState<{ productId: string; qty: string }[]>([]);
  const [note, setNote] = useState('');
  const extras = useQuery({ queryKey: [...workKey(b.id), 'extras'], queryFn: () => get<Extras>(`/v1/branches/${b.id}/care/services`), staleTime: 300_000 });
  const act = useCareAction({ success: 'care.offer.sent', onDone: onClose });
  const service = extras.data?.services.find((s) => s.id === serviceId);
  const open = service !== undefined && service.priceType !== 'fixed';
  const groups = [...new Set(service?.options.filter((o) => o.required && o.groupKey).map((o) => o.groupKey))];
  const extra = options.find((o) => `${o.item.id}:${o.id}` === option);
  const ready =
    kind === 'option'
      ? Boolean(extra)
      : kind === 'service'
        ? Boolean(service) && (!open || price !== null) && groups.every((g) => service?.options.some((o) => o.groupKey === g && chosen.includes(o.id)))
        : Boolean(itemId) && price !== null && note.trim().length > 0 && materials.every((m) => Number(m.qty) > 0);
  const common = { version: w.version, note: note.trim() };
  const body =
    kind === 'option'
      ? { type: kind, itemId: extra?.item.id, optionId: extra?.id, ...common }
      : kind === 'service'
        ? { type: kind, selection: { serviceId, optionIds: chosen, staffId: null }, price: open ? price : null, ...common }
        : { type: kind, itemId, price, minutes: Number(minutes) || 0, materials: materials.map((m) => ({ productId: m.productId, qty: Number(m.qty) })), ...common };
  const toggle = (o: { id: string; groupKey: string | null }) =>
    setChosen((now) => {
      if (now.includes(o.id)) return now.filter((x) => x !== o.id);
      const same = o.groupKey ? (service?.options.filter((x) => x.groupKey === o.groupKey).map((x) => x.id) ?? []) : [];
      return [...now.filter((x) => !same.includes(x)), o.id];
    });
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('care.offer.make')}
      description={t('care.offer.make_hint')}
      footer={
        <Button busy={act.busy} disabled={!ready} onClick={() => act.run({ path: `${carePath(b.id, w.id)}/changes`, body })}>
          {t('care.offer.send')}
        </Button>
      }
    >
      <div className="grid gap-6">
        <Choices
          layout="chips"
          label={t('care.offer.kind')}
          value={kind}
          onValue={(k) => {
            setKind(k);
            setPrice(k === 'price' ? (items.find((i) => i.id === itemId)?.price ?? null) : null);
          }}
          options={kinds.map((k) => ({ value: k, label: t(`care.offer.kind.${k}`) }))}
        />
        {kind === 'option' && (
          <Choices
            label={t('care.offer.kind.option')}
            value={option}
            onValue={setOption}
            options={options.map((o) => ({
              value: `${o.item.id}:${o.id}`,
              label: pick(o.name),
              hint: `${o.priceDelta ? money(o.priceDelta) : t('care.offer.same_price')}${o.minutesDelta ? `, ${t('care.offer.longer', { n: o.minutesDelta })}` : ''}`,
            }))}
          />
        )}
        {kind === 'service' &&
          (extras.isPending ? (
            <Loading rows={2} />
          ) : !extras.data ? (
            <PartFailed query={extras} part={t('desk.services')} />
          ) : (
            <>
              <Field label={t('care.offer.service')}>
                <Select
                  value={serviceId}
                  onChange={(e) => {
                    const next = extras.data?.services.find((s) => s.id === e.target.value);
                    setService(e.target.value);
                    setChosen([]);
                    setPrice(next?.priceMin ?? null);
                  }}
                >
                  <option value="">{t('care.choose')}</option>
                  {extras.data?.services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {pick(s.name)}, {money(s.priceMin)}, {t('common.minutes', { n: s.minutes })}
                    </option>
                  ))}
                </Select>
              </Field>
              {service && service.options.length > 0 && (
                <fieldset className="flex flex-wrap gap-2">
                  <legend className="mb-2 font-bold">{t('care.offer.options')}</legend>
                  {service.options.map((o) => (
                    <Button key={o.id} variant={chosen.includes(o.id) ? 'default' : 'outline'} aria-pressed={chosen.includes(o.id)} onClick={() => toggle(o)}>
                      {pick(o.name)}
                      {o.priceDelta > 0 && ` +${money(o.priceDelta)}`}
                    </Button>
                  ))}
                </fieldset>
              )}
              {open && (
                <Field label={t('care.offer.price')} hint={t('care.offer.price_open')}>
                  <MoneyInput value={price} onValue={setPrice} />
                </Field>
              )}
            </>
          ))}
        {kind === 'price' && (
          <>
            {items.length > 1 && (
              <Field label={t('care.offer.service')}>
                <Select
                  value={itemId}
                  onChange={(e) => {
                    setItem(e.target.value);
                    setPrice(items.find((i) => i.id === e.target.value)?.price ?? null);
                  }}
                >
                  {items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {pick(i.title)}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label={t('care.offer.new_price')} hint={extras.data && !extras.data.discounts ? t('care.offer.no_discount') : undefined}>
              <MoneyInput value={price} onValue={setPrice} />
            </Field>
            <Field label={t('care.offer.minutes')} hint={t('care.offer.minutes_hint')}>
              <Input inputMode="numeric" className="tabular max-w-28" value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/\D/g, '').slice(0, 3))} />
            </Field>
            {extras.data && extras.data.products.length > 0 && (
              <fieldset className="grid gap-3">
                <legend className="font-bold">{t('care.offer.materials')}</legend>
                <p className="text-sm text-muted-foreground">{t('care.offer.materials_hint')}</p>
                {materials.map((m) => {
                  const p = extras.data.products.find((x) => x.id === m.productId);
                  const name = p?.name ?? '';
                  return (
                    <div key={m.productId} className="flex items-end gap-2">
                      <Field label={t('care.offer.material_amount', { name })} className="min-w-0 flex-1">
                        <Input
                          inputMode="numeric"
                          autoComplete="off"
                          className="tabular max-w-28"
                          value={m.qty}
                          onChange={(e) => setMaterials((all) => all.map((x) => (x.productId === m.productId ? { ...x, qty: e.target.value.replace(/\D/g, '').slice(0, 5) } : x)))}
                        />
                      </Field>
                      <span className="flex min-h-11 items-center">{p && t(`stock.unit.${p.unit}`)}</span>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={t('care.offer.material_remove', { name })}
                        onClick={() => setMaterials((all) => all.filter((x) => x.productId !== m.productId))}
                      >
                        <X aria-hidden />
                      </Button>
                    </div>
                  );
                })}
                {materials.length < 5 && (
                  <Select
                    aria-label={t('care.offer.material_add')}
                    value=""
                    onChange={(e) => e.target.value && setMaterials((all) => [...all, { productId: e.target.value, qty: '' }])}
                  >
                    <option value="">{t('care.offer.material_add')}</option>
                    {extras.data.products
                      .filter((p) => !materials.some((m) => m.productId === p.id))
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </Select>
                )}
              </fieldset>
            )}
          </>
        )}
        <Field label={t('care.offer.note')} hint={t('care.offer.note_hint')} optional={kind !== 'price'}>
          <Textarea maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}
