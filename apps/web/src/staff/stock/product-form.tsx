import { type FormEvent, useState } from 'react';
import { asTyped, Button, Checkbox, Field, Input, MoneyInput, Select, Sheet } from '@/components/ui';
import { firstWrong } from '@/lib/first-wrong';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { KINDS, NumberInput, type Product, type ProductKind, type Unit } from './parts.tsx';
import { ScanButton } from './scan.tsx';

type Editable = Pick<Product, 'id' | 'sku' | 'barcode' | 'name' | 'kind' | 'baseUnit' | 'packSize' | 'price' | 'lotTracked' | 'status' | 'version'> & {
  used: boolean;
  shown: boolean;
};

export function ProductForm({ product, onClose, onSaved }: { product?: Editable; onClose(): void; onSaved?(id: string): void }) {
  const { t } = useI18n();
  const branch = useBranch();
  const [d, setD] = useState({
    sku: product?.sku ?? '',
    barcode: product?.barcode ?? '',
    name: product?.name ?? '',
    kind: product?.kind ?? ('retail' as ProductKind),
    baseUnit: product?.baseUnit ?? ('ml' as Unit),
    packSize: product?.packSize ?? (null as number | null),
    price: product?.price ?? (null as number | null),
    lotTracked: product?.lotTracked ?? true,
    shown: product?.shown ?? false,
  });
  const [retired, setRetired] = useState(product?.status === 'retired');
  const [tried, setTried] = useState(false);
  const set = (patch: Partial<typeof d>) => setD({ ...d, ...patch });
  const save = useAction<{ id?: string }>({
    refresh: [['stock', branch.id]],
    onDone: (r) => {
      onClose();
      if (r.id) onSaved?.(r.id);
    },
  });
  const packMissing = !d.packSize;
  const priceMissing = d.kind === 'retail' && d.price === null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (packMissing || priceMissing) return firstWrong(e.currentTarget);
    const body = { ...d, price: d.kind === 'retail' ? d.price : null };
    if (product) save.run({ method: 'PUT', path: `/v1/stock/products/${product.id}`, body: { product: body, status: retired ? 'retired' : 'active', version: product.version } });
    else save.run({ path: '/v1/stock/products', body });
  };
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={product ? t('stock.edit_product') : t('stock.add_product')}
      footer={
        <Button type="submit" form="product" busy={save.busy}>
          {product ? t('common.save') : t('stock.add_product')}
        </Button>
      }
    >
      <form id="product" onSubmit={submit} className="grid gap-5">
        <Field label={t('common.name')}>
          <Input required maxLength={120} autoComplete="off" value={d.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label={t('stock.kind')} hint={t(`stock.kind_hint.${d.kind}`)}>
          <Select value={d.kind} onChange={(e) => set({ kind: e.target.value as ProductKind })}>
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {t(`stock.kind.${k}`)}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t('stock.sku')} hint={t('stock.sku_hint')}>
            <Input {...asTyped} required maxLength={40} value={d.sku} onChange={(e) => set({ sku: e.target.value })} />
          </Field>
          <Field label={t('stock.barcode')} optional hint={t('stock.barcode_hint')}>
            <Input
              {...asTyped}
              maxLength={40}
              pattern="[\w\-]*"
              value={d.barcode}
              onChange={(e) => set({ barcode: e.target.value })}
              onKeyDown={(e) => {
                // A scanner ends with Enter, which must not send a half-finished form.
                if (e.key === 'Enter') e.preventDefault();
              }}
            />
          </Field>
          <ScanButton className="self-end justify-self-start" onCode={(barcode) => set({ barcode })} />
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label={t('stock.unit')} hint={product?.used ? t('stock.unit_fixed') : t('stock.unit_hint')}>
            <Select value={d.baseUnit} disabled={product?.used ?? false} onChange={(e) => set({ baseUnit: e.target.value as Unit })}>
              {(['ml', 'g', 'pc'] as const).map((u) => (
                <option key={u} value={u}>
                  {t(`stock.unit_name.${u}`)}
                </option>
              ))}
            </Select>
          </Field>
          {product?.used ? null : (
            <Field label={t('stock.pack_size')} hint={t('stock.pack_size_hint')} error={tried && packMissing ? t('stock.pack_size_missing') : undefined}>
              <NumberInput value={d.packSize} onValue={(packSize) => set({ packSize })} unit={t(`stock.unit.${d.baseUnit}`)} />
            </Field>
          )}
        </div>
        {d.kind === 'retail' && (
          <Field label={t('stock.price')} hint={t('stock.price_hint')} error={tried && priceMissing ? t('stock.price_missing') : undefined}>
            <MoneyInput value={d.price} onValue={(price) => set({ price })} />
          </Field>
        )}
        {d.kind === 'retail' && <Checkbox label={t('stock.shown')} hint={t('stock.shown_hint')} checked={d.shown} onCheckedChange={(v) => set({ shown: v === true })} />}
        <Checkbox label={t('stock.lot_tracked')} hint={t('stock.lot_tracked_hint')} checked={d.lotTracked} onCheckedChange={(v) => set({ lotTracked: v === true })} />
        {product && <Checkbox label={t('stock.retire')} hint={t('stock.retire_hint')} checked={retired} onCheckedChange={(v) => setRetired(v === true)} />}
      </form>
    </Sheet>
  );
}
