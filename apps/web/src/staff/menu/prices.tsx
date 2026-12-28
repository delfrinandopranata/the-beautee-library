import { addDays, dayBounds, lowestPrice, movedPrice, PRICE_STEPS, type PriceMove } from '@tbl/domain';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button, Checkbox, Choices, Field, Input, MoneyInput, Select, Sheet } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { usePrice } from '@/site/public/catalog.ts';
import { NumberInput, useToday } from '../stock/parts.tsx';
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
  const { t, pick, date, money, currency } = useI18n();
  const { session } = useSession();
  const b = useBranch();
  const today = useToday();
  const price = usePrice();
  const steps = PRICE_STEPS[currency];
  const [way, setWay] = useState<'up' | 'down'>('up');
  const [by, setBy] = useState<PriceMove['by']>('percent');
  const [share, setShare] = useState<number | null>(null);
  const [amount, setAmount] = useState<number | null>(null);
  const [round, setRound] = useState(steps[0] ?? 1);
  const [extras, setExtras] = useState(true);
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [day, setDay] = useState(addDays(today, 1));
  const [tried, setTried] = useState(false);

  const size = by === 'percent' ? share : amount;
  const sized = size !== null && size > 0 && (by === 'amount' || size <= 90);
  const move: PriceMove = { by, value: sized ? (way === 'up' ? size : -size) : 0, round };
  const outlets = new Set((session?.branches ?? []).map((x) => x.id));
  const groups = menu.categories
    .map((c) => ({ c, lines: menu.services.filter((s) => s.categoryId === c.id).flatMap((s) => lineOf(s, move, extras && by === 'percent', outlets)) }))
    .filter((g) => g.lines.length > 0);
  const chosen = groups.flatMap((g) => g.lines).filter((l) => !l.out && !l.same && !left.has(l.s.id));
  const dated = when === 'now' || (/^\d{4}-\d{2}-\d{2}$/.test(day) && day > today && day <= addDays(today, 730));
  const start = when === 'now' || !dated ? null : dayBounds(day, b.timeZone).start;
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
  const send = () => {
    setTried(true);
    if (!sized || !dated || chosen.length === 0) return;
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
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('menu.prices_way')}>
            <Select value={way} onChange={(e) => setWay(e.target.value as 'up' | 'down')}>
              <option value="up">{t('menu.prices_up')}</option>
              <option value="down">{t('menu.prices_down')}</option>
            </Select>
          </Field>
          <Field label={t('menu.prices_by')}>
            <Select value={by} onChange={(e) => setBy(e.target.value as PriceMove['by'])}>
              <option value="percent">{t('menu.prices_percent')}</option>
              <option value="amount">{t('menu.prices_amount')}</option>
            </Select>
          </Field>
          <Field label={t('menu.prices_value')} error={tried && !sized ? t(by === 'percent' ? 'menu.prices_need' : 'menu.prices_need_amount') : undefined}>
            {by === 'percent' ? <NumberInput value={share} onValue={setShare} unit="%" /> : <MoneyInput value={amount} onValue={setAmount} />}
          </Field>
          <Field label={t('menu.prices_round')}>
            <Select value={round} onChange={(e) => setRound(Number(e.target.value))}>
              {steps.map((n) => (
                <option key={n} value={n}>
                  {money(n)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {by === 'percent' && <Checkbox label={t('menu.prices_options')} checked={extras} onCheckedChange={(on) => setExtras(on === true)} />}
        <section className="grid gap-4">
          <h3>{t('menu.prices_services')}</h3>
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
          {tried && sized && chosen.length === 0 && (
            <p role="alert" className="font-bold text-destructive">
              {t('menu.prices_none')}
            </p>
          )}
        </section>
        <section className="grid gap-3">
          <h3>{t('menu.when')}</h3>
          <Choices<'now' | 'later'>
            label={t('menu.when')}
            value={when}
            onValue={setWhen}
            options={[
              { value: 'now', label: t('menu.when_now') },
              { value: 'later', label: t('menu.when_later'), hint: t('menu.when_later_hint') },
            ]}
          />
          {when === 'later' && (
            <Field label={t('menu.starts_on')} className="max-w-60" error={dated ? undefined : t('menu.need.date')}>
              <Input type="date" min={addDays(today, 1)} max={addDays(today, 730)} value={day} onChange={(e) => setDay(e.target.value)} />
            </Field>
          )}
          <p className="text-muted-foreground">{t('menu.booked_keep')}</p>
        </section>
      </div>
    </Sheet>
  );
}
