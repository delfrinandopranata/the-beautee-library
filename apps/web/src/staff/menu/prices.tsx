import { lowestPrice, movedPrice, type PriceMove } from '@tbl/domain';
import { useState } from 'react';
import { toast } from 'sonner';
import { Missing, useMistakes } from '@/components/mistakes';
import { Button, Checkbox, Sheet } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { usePrice } from '@/site/public/catalog.ts';
import { usePriceMove, usePriceStart } from '../price-move.tsx';
import { MENU_KEYS, type Menu, type MenuService, timeline, type Version } from './data.ts';

interface Line {
  s: MenuService;
  now: Version;
  next: { priceMin: number; priceMax: number; options: { id: string; priceDelta: number }[] };
  /** Why this service cannot take part. */
  out: 'menu.prices_waiting' | 'menu.prices_elsewhere' | 'menu.prices_free' | null;
  same: boolean;
}

function lineOf(s: MenuService, move: PriceMove, extras: boolean, outlets: ReadonlySet<string>): Line[] {
  const l = timeline(s);
  if (s.status !== 'published' || !l.current) return [];
  const now = l.current;
  const options = now.optionRules.map((o) => ({ ...o, priceDelta: extras ? movedPrice(o.priceDelta, move) : o.priceDelta }));
  const next = { priceMin: movedPrice(now.priceMin, move), priceMax: movedPrice(now.priceMax, move), options: options.map((o) => ({ id: o.id, priceDelta: o.priceDelta })) };
  const free = (now.priceMin > 0 && next.priceMin === 0) || lowestPrice({ priceMin: next.priceMin, options }) < 0;
  return [
    {
      s,
      now,
      next,
      out: l.draft || l.planned.length ? 'menu.prices_waiting' : s.branchIds.some((x) => !outlets.has(x)) ? 'menu.prices_elsewhere' : free ? 'menu.prices_free' : null,
      same: next.priceMin === now.priceMin && next.priceMax === now.priceMax && options.every((o, i) => o.priceDelta === now.optionRules[i]?.priceDelta),
    },
  ];
}

/** Raise or lower many prices together. Every new price is on the screen before anything changes. */
export function PricesSheet({ menu, onClose }: { menu: Menu; onClose(): void }) {
  const { t, pick, date } = useI18n();
  const { session } = useSession();
  const b = useBranch();
  const price = usePrice();
  const { move, sized, fields } = usePriceMove();
  const [extras, setExtras] = useState(true);
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const begin = usePriceStart();
  const { start, dated } = begin;
  const [tried, setTried] = useState(false);

  const outlets = new Set((session?.branches ?? []).map((x) => x.id));
  const groups = menu.categories
    .map((c) => ({ c, lines: menu.services.filter((s) => s.categoryId === c.id).flatMap((s) => lineOf(s, move, extras && move.by === 'percent', outlets)) }))
    .filter((g) => g.lines.length > 0);
  const chosen = groups.flatMap((g) => g.lines).filter((l) => !l.out && !l.same && !left.has(l.s.id));
  const save = useAction<{ changed: number }>({
    refresh: MENU_KEYS,
    success: null,
    onDone: ({ changed }) => {
      toast.success(start === null ? t('menu.prices_done', { n: changed }) : t('menu.prices_planned', { n: changed, date: date(start, b.timeZone, 'medium') }));
      onClose();
    },
  });
  const toggle = (ids: readonly string[], on: boolean) =>
    setLeft((was) => {
      const next = new Set(was);
      for (const id of ids) on ? next.delete(id) : next.add(id);
      return next;
    });
  const nothing = sized && chosen.length === 0;
  const mistakes = useMistakes([
    { place: 'price-size', label: t('menu.prices_value'), wrong: !sized },
    { place: 'price-lines', label: t('menu.prices_services'), wrong: nothing },
    { place: 'price-start', label: t('menu.starts_on'), wrong: !dated },
  ]);
  const send = () => {
    setTried(true);
    if (mistakes.stop()) return;
    save.run({ path: '/v1/services/prices', body: { services: chosen.map((l) => ({ id: l.s.id, version: l.s.version, ...l.next })), publishAt: start } });
  };
  return (
    <Sheet
      open
      wide
      onOpenChange={onClose}
      title={t('menu.prices_title')}
      description={t('menu.prices_hint')}
      footer={
        <Button size="lg" busy={save.busy} onClick={send}>
          {sized && chosen.length > 0 ? t('menu.prices_save', { n: chosen.length }) : t('menu.prices')}
        </Button>
      }
    >
      <div className="grid gap-6">
        {mistakes.list}
        {fields(tried)}
        {move.by === 'percent' && <Checkbox label={t('menu.prices_options')} checked={extras} onCheckedChange={(on) => setExtras(on === true)} />}
        <fieldset id="price-lines" aria-labelledby="price-lines-title" aria-describedby={tried && nothing ? 'price-lines-error' : undefined} className="grid gap-4">
          <h3 id="price-lines-title">{t('menu.prices_services')}</h3>
          {tried && nothing && <Missing id="price-lines-error">{t('menu.prices_none')}</Missing>}
          {groups.map(({ c, lines }) => {
            const open = lines.filter((l) => !l.out);
            const name = pick({ id: c.nameId, en: c.nameEn });
            return (
              <fieldset key={c.id} className="border-t border-border pt-2">
                <legend className="sr-only">{name}</legend>
                <Checkbox
                  label={<span className="font-bold">{t('menu.prices_all', { name })}</span>}
                  disabled={open.length === 0}
                  checked={open.length > 0 && open.every((l) => !left.has(l.s.id))}
                  onCheckedChange={(on) =>
                    toggle(
                      open.map((l) => l.s.id),
                      on === true,
                    )
                  }
                />
                <div className="pl-9">
                  {lines.map((l) => {
                    const old = price(l.now);
                    const next = price({ ...l.now, ...l.next });
                    return (
                      <Checkbox
                        key={l.s.id}
                        label={pick(l.now.name)}
                        disabled={l.out !== null}
                        checked={l.out === null && !left.has(l.s.id)}
                        onCheckedChange={(on) => toggle([l.s.id], on === true)}
                        hint={
                          <span className="tabular">
                            {l.out
                              ? t(l.out)
                              : l.same || left.has(l.s.id)
                                ? t('menu.prices_same', { price: old })
                                : old === next
                                  ? t('menu.prices_extras', { price: old })
                                  : t('menu.prices_line', { old, new: next })}
                          </span>
                        }
                      />
                    );
                  })}
                </div>
              </fieldset>
            );
          })}
        </fieldset>
        <section className="grid gap-3">
          {begin.fields}
          <p className="text-muted-foreground">{t('menu.booked_keep')}</p>
        </section>
      </div>
    </Sheet>
  );
}
