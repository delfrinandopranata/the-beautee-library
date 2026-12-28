import { movedPrice } from '@tbl/domain';
import { useState } from 'react';
import { toast } from 'sonner';
import { Missing, useMistakes } from '@/components/mistakes';
import { Button, Checkbox, Sheet } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { usePriceMove, usePriceStart } from '../price-move.tsx';
import type { Product } from './parts.tsx';

/** Raise or lower the prices of many products together. Every new price is on the screen before anything changes. */
export function ProductPrices({ products, onClose }: { products: readonly Product[]; onClose(): void }) {
  const { t, money, date } = useI18n();
  const branch = useBranch();
  const { move, sized, fields } = usePriceMove();
  const begin = usePriceStart();
  const { start, dated } = begin;
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [tried, setTried] = useState(false);
  const lines = products.map((p) => {
    const old = p.price ?? 0;
    const next = movedPrice(old, move);
    const out = p.nextPriceAt !== null ? t('stock.prices_waiting') : next === 0 ? t('stock.prices_free') : null;
    return { p, old, next, out };
  });
  const open = lines.filter((l) => !l.out);
  const chosen = open.filter((l) => l.next !== l.old && !left.has(l.p.id));
  const save = useAction<{ changed: number }>({
    refresh: [['stock'], ['money']],
    success: null,
    onDone: ({ changed }) => {
      toast.success(start === null ? t('menu.prices_done', { n: changed }) : t('menu.prices_planned', { n: changed, date: date(start, branch.timeZone, 'medium') }));
      onClose();
    },
  });
  const nothing = sized && chosen.length === 0;
  const mistakes = useMistakes([
    { place: 'price-size', label: t('menu.prices_value'), wrong: !sized },
    { place: 'price-lines', label: t('stock.all_products'), wrong: nothing },
    { place: 'price-start', label: t('menu.starts_on'), wrong: !dated },
  ]);
  const send = () => {
    setTried(true);
    if (mistakes.stop()) return;
    save.run({ path: '/v1/stock/products/prices', body: { products: chosen.map((l) => ({ id: l.p.id, version: l.p.version, price: l.next })), startsAt: start } });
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
        {mistakes.list}
        {fields(tried)}
        <fieldset id="price-lines" aria-describedby={tried && nothing ? 'price-lines-error' : undefined} className="border-t border-border pt-2">
          <legend className="sr-only">{t('stock.all_products')}</legend>
          {tried && nothing && <Missing id="price-lines-error">{t('stock.prices_none')}</Missing>}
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
                  disabled={l.out !== null}
                  checked={l.out === null && !left.has(l.p.id)}
                  onCheckedChange={(on) =>
                    setLeft((was) => {
                      const next = new Set(was);
                      on === true ? next.delete(l.p.id) : next.add(l.p.id);
                      return next;
                    })
                  }
                  hint={
                    <span className="tabular">
                      {l.out ? l.out : stays ? t('menu.prices_same', { price: money(l.old) }) : t('menu.prices_line', { old: money(l.old), new: money(l.next) })}
                    </span>
                  }
                />
              );
            })}
          </div>
        </fieldset>
        <section className="grid gap-3">{begin.fields}</section>
      </div>
    </Sheet>
  );
}
