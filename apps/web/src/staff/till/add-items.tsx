import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, Button, Empty, Failed, Field, Input, Loaded, MoneyInput, Sheet } from '@/components/ui';
import { ask } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useWelcome } from '../floor/lookup.tsx';
import { exact, List, matches } from '../stock/parts.tsx';
import { ScanButton } from '../stock/scan.tsx';
import { type CartLine, onSubmit, type TillItems, useItems, useOutletPath } from './data.ts';

const line = (kind: CartLine['kind'], refId: string | null, amount: number | null = null): CartLine => ({
  key: crypto.randomUUID(),
  kind,
  refId,
  qty: 1,
  amount,
  staff: [],
});

export function AddItems({ stored, busy, onAdd, onClose }: { stored: boolean; busy: boolean; onAdd(l: CartLine): void; onClose(): void }) {
  const { t } = useI18n();
  const query = useItems();
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={t(stored ? 'pos.add_stored' : 'pos.add_product')} {...(stored ? { description: t('pos.add_stored_hint') } : {})}>
      <Loaded query={query}>{(d) => (stored ? <Stored items={d} busy={busy} onAdd={onAdd} /> : <Products items={d} busy={busy} onAdd={onAdd} />)}</Loaded>
    </Sheet>
  );
}

function Products({ items, busy, onAdd }: { items: TillItems; busy: boolean; onAdd(l: CartLine): void }) {
  const { t, money } = useI18n();
  const [q, setQ] = useState('');
  const found = items.products.filter((p) => matches(p, q));
  /** A scanned pack goes straight on the bill. One that is not known or not on the shelf shows why it does not. */
  const scanned = (code: string) => {
    const hit = exact(items.products, code);
    if (hit && hit.available > 0 && !busy) onAdd(line('product', hit.id));
    else setQ(code);
  };
  if (!items.products.length) return <Empty title={t('pos.no_products')}>{t('pos.no_products_hint')}</Empty>;
  return (
    <div className="grid gap-4">
      <Field label={t('pos.search_product')} hint={t('stock.scan_hint')}>
        <Input
          type="search"
          autoComplete="off"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || !q.trim()) return;
            e.preventDefault();
            scanned(q);
          }}
        />
      </Field>
      <ScanButton className="justify-self-start" onCode={scanned} />
      {found.length === 0 && <p role="status">{t('pos.nothing_found')}</p>}
      {found.length > 0 && (
        <List label={t('pos.products')}>
          {found.slice(0, 60).map((p) => (
            <li key={p.id}>
              <button
                type="button"
                disabled={busy || p.available < 1}
                onClick={() => onAdd(line('product', p.id))}
                className="flex min-h-14 w-full items-center justify-between gap-4 px-4 py-2 text-left hover:bg-secondary disabled:opacity-60"
              >
                <span className="min-w-0">
                  <span className="block font-bold">{p.name}</span>
                  <span className="block text-sm text-muted-foreground">{p.available > 0 ? t('pos.on_shelf', { n: p.available }) : t('pos.out_of_stock')}</span>
                </span>
                <span className="tabular shrink-0 font-bold">{money(p.price)}</span>
              </button>
            </li>
          ))}
        </List>
      )}
    </div>
  );
}

function Stored({ items, busy, onAdd }: { items: TillItems; busy: boolean; onAdd(l: CartLine): void }) {
  const { t, money, pick } = useI18n();
  const [gift, setGift] = useState<number | null>(null);
  const plans = [
    ...items.packages.map((p) => ({
      kind: 'package' as const,
      id: p.id,
      name: pick({ id: p.nameId, en: p.nameEn }),
      price: p.price,
      detail: t('pos.package_terms', { n: p.visits, days: p.validDays }),
    })),
    ...items.memberships.map((m) => ({
      kind: 'membership' as const,
      id: m.id,
      name: pick({ id: m.nameId, en: m.nameEn }),
      price: m.price,
      detail: t('pos.membership_terms', { days: m.periodDays }),
    })),
  ];
  return (
    <div className="grid gap-6">
      {plans.length > 0 && (
        <List label={t('pos.plans')}>
          {plans.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                disabled={busy}
                onClick={() => onAdd(line(p.kind, p.id))}
                className="flex min-h-14 w-full items-center justify-between gap-4 px-4 py-2 text-left hover:bg-secondary disabled:opacity-60"
              >
                <span className="min-w-0">
                  <span className="block font-bold">{p.name}</span>
                  <span className="block text-sm text-muted-foreground">{p.detail}</span>
                </span>
                <span className="tabular shrink-0 font-bold">{money(p.price)}</span>
              </button>
            </li>
          ))}
        </List>
      )}
      <form className="grid gap-3" onSubmit={onSubmit(() => gift && onAdd(line('gift', null, gift)))}>
        <h3>{t('pos.gift')}</h3>
        <Field label={t('pos.gift_value')} hint={t('pos.gift_hint')}>
          <MoneyInput value={gift} onValue={setGift} />
        </Field>
        <div>
          <Button type="submit" busy={busy} disabled={!gift}>
            {t('pos.gift_add')}
          </Button>
        </div>
      </form>
    </div>
  );
}

interface Match {
  id: string;
  name: string;
  phone: string;
  here?: boolean;
}

/** Search by name or phone. The search text travels in the body, never in an address. */
export function ClientSearch({ onPick, busy }: { onPick(c: { id: string; name: string }): void; busy?: boolean }) {
  const { t } = useI18n();
  const at = useOutletPath();
  const [q, setQ] = useState('');
  const welcome = useWelcome(onPick);
  const search = useMutation({
    mutationFn: async () => {
      const phone = q.trim();
      const known = await ask<{ clients: Match[] }>(at('till/clients'), { search: phone });
      // Nobody here has this number. A client of another outlet, or one who never visited, is found by all of it.
      const more = known.clients.length === 0 && phone.replace(/\D/g, '').length >= 8;
      return { phone, clients: more ? (await ask<{ clients: Match[] }>(at('desk/find'), { q: phone })).clients : known.clients };
    },
  });
  return (
    <div className="grid gap-4">
      <form className="flex items-end gap-2 max-[20rem]:flex-wrap" onSubmit={onSubmit(() => search.mutate())}>
        <Field label={t('pos.find_client')} className="flex-1 max-[20rem]:basis-full">
          <Input type="search" autoComplete="off" minLength={2} maxLength={80} value={q} onChange={(e) => setQ(e.target.value)} />
        </Field>
        <Button type="submit" variant="secondary" busy={search.isPending} disabled={q.trim().length < 2}>
          {t('common.search')}
        </Button>
      </form>
      {search.error && <Failed error={search.error} />}
      <div role="status">
        {search.data?.clients.length === 0 && <p>{t('pos.no_client_found')}</p>}
        {search.data && search.data.clients.length > 0 && (
          <List label={t('pos.clients')}>
            {search.data.clients.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  disabled={busy || welcome.busy}
                  onClick={() => welcome.choose(c, search.data.phone)}
                  className="flex min-h-14 w-full flex-wrap items-center justify-between gap-x-4 px-4 py-2 text-left hover:bg-secondary"
                >
                  <span className="font-bold">{c.name}</span>
                  <span className="tabular text-sm text-muted-foreground">{c.phone}</span>
                  {c.here === false && <span className="basis-full text-sm">{t('desk.other_outlet')}</span>}
                </button>
              </li>
            ))}
          </List>
        )}
      </div>
    </div>
  );
}

export function ClientPicker({ current, busy, onPick, onClose }: { current: { name: string } | null; busy: boolean; onPick(id: string | null): void; onClose(): void }) {
  const { t } = useI18n();
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()} title={t('pos.pick_client')} description={t('pos.pick_client_hint')}>
      {current && (
        <p className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <Badge>{current.name}</Badge>
          <Button variant="outline" busy={busy} onClick={() => onPick(null)}>
            {t('pos.without_client')}
          </Button>
        </p>
      )}
      <ClientSearch busy={busy} onPick={(c) => onPick(c.id)} />
    </Sheet>
  );
}
