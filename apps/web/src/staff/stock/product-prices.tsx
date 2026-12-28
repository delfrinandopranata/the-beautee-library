import { movedPrice } from '@tbl/domain';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button, Checkbox, Sheet } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useAction } from '@/lib/use-action';
import { usePriceMove } from '../price-move.tsx';
import type { Product } from './parts.tsx';

/** Raise or lower the prices of many products together. Every new price is on the screen before anything changes. */
export function ProductPrices({ products, onClose }: { products: readonly Product[]; onClose(): void }) {
  const { t, money } = useI18n();
  const { move, sized, fields } = usePriceMove();
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [tried, setTried] = useState(false);
  const lines = products.map((p) => {
    const old = p.price ?? 0;
    const next = movedPrice(old, move);
    return { p, old, next, free: next === 0 };
  });
  const open = lines.filter((l) => !l.free);
  const chosen = open.filter((l) => l.next !== l.old && !left.has(l.p.id));
  const save = useAction<{ changed: number }>({
    refresh: [['stock'], ['money']],
    success: null,
    onDone: ({ changed }) => {
      toast.success(t('menu.prices_done', { n: changed }));
      onClose();
    },
  });
  const send = () => {
    setTried(true);
    if (sized && chosen.length > 0) save.run({ path: '/v1/stock/products/prices', body: { products: chosen.map((l) => ({ id: l.p.id, version: l.p.version, price: l.next })) } });
  };
  return (
    <Sheet
      open
      wide
      onOpenChange={onClose}
      title={t('menu.prices_title')}
      description={t('stock.prices_hint')}
      footer={
        <Button size="lg" busy={save.busy} onClick={send}>
          {sized && chosen.length > 0 ? t('menu.prices_save', { n: chosen.length }) : t('menu.prices')}
        </Button>
      }
    >
      <div className="grid gap-6">
        {fields(tried)}
        <fieldset className="border-t border-border pt-2">
          <legend className="sr-only">{t('stock.all_products')}</legend>
          <Checkbox
            label={<span className="font-bold">{t('stock.all_products')}</span>}
            disabled={open.length === 0}
            checked={open.length > 0 && open.every((l) => !left.has(l.p.id))}
            onCheckedChange={(on) => setLeft(on === true ? new Set() : new Set(open.map((l) => l.p.id)))}
          />
          <div className="pl-9">
            {lines.map((l) => {
              const stays = l.next === l.old || left.has(l.p.id);
              return (
                <Checkbox
                  key={l.p.id}
                  label={l.p.name}
                  disabled={l.free}
                  checked={!l.free && !left.has(l.p.id)}
                  onCheckedChange={(on) =>
                    setLeft((was) => {
                      const next = new Set(was);
                      on === true ? next.delete(l.p.id) : next.add(l.p.id);
                      return next;
                    })
                  }
                  hint={
                    <span className="tabular">
                      {l.free ? t('stock.prices_free') : stays ? t('menu.prices_same', { price: money(l.old) }) : t('menu.prices_line', { old: money(l.old), new: money(l.next) })}
                    </span>
                  }
                />
              );
            })}
          </div>
          {tried && sized && chosen.length === 0 && (
            <p role="alert" className="font-bold text-destructive">
              {t('stock.prices_none')}
            </p>
          )}
        </fieldset>
      </div>
    </Sheet>
  );
}
