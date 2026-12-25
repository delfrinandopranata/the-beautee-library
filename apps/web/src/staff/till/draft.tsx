import { useQueryClient } from '@tanstack/react-query';
import { Ellipsis, Gift, HandCoins, Hourglass, Minus, PackageCheck, Percent, Plus, ShoppingBag, Tag, Trash2, UserRound, Users } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { Badge, Button, Confirm, Menu, MenuItem, Note } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { BackLink, List, Row } from '../stock/parts.tsx';
import { AddItems, ClientPicker } from './add-items.tsx';
import { type Cart, type DraftLine, type DraftSale, errorKey, saleKey, useMoneyKeys, useOutletPath } from './data.ts';
import { DiscountSheet, PromoSheet, SplitSheet, TipSheet } from './draft-sheets.tsx';
import type { GiftCode } from './gift-codes.tsx';
import { PackageOffers } from './package-offers.tsx';
import { Totals } from './totals.tsx';

type Open = null | 'items' | 'stored' | 'client' | 'promo' | 'tips' | 'issue' | 'discard' | { discount: string | null } | { split: DraftLine };

/** An open sale. Every change is priced by the server, so what is shown is what will be charged. */
export function DraftPage({ sale: s, onGifts }: { sale: DraftSale; onGifts(g: GiftCode[]): void }) {
  const { t, pick, money, date, time } = useI18n();
  const { can } = useSession();
  const branch = useBranch();
  const queries = useQueryClient();
  const go = useNavigate();
  const at = useOutletPath();
  const refresh = useMoneyKeys();
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const edits = can('pos.sell');
  const manager = can('pos.adjust');

  const cart = useAction<DraftSale>({
    success: null,
    onDone: (next) => {
      queries.setQueryData(saleKey(branch.id, s.id), next);
      close();
    },
  });
  /** Send the whole cart with one change. */
  const save = (change: Partial<Cart>, clientId = s.client?.id ?? null) => {
    const { lines, splits, promo, tips, discounts } = { ...s.cart, ...change };
    cart.run({
      method: 'PUT',
      path: at(`sales/${s.id}/cart`),
      body: {
        clientId,
        lines,
        splits,
        promo,
        tips,
        discounts: discounts.map(({ id, lineKey, type, value, reason }) => ({ id, lineKey, type, value, reason })),
        version: s.version,
      },
    });
  };
  const approve = useAction({ refresh, success: 'pos.discount_approved' });
  const issue = useAction<{ gifts: GiftCode[] }>({
    refresh,
    success: 'pos.issued',
    onDone: (r) => {
      close();
      onGifts(r.gifts);
    },
  });
  const discard = useAction({ refresh, success: 'pos.discarded', onDone: () => void go('/team/till') });
  const removeLine = (key: string) => save({ lines: s.cart.lines.filter((l) => l.key !== key), discounts: s.cart.discounts.filter((d) => d.lineKey !== key) });
  const quantity = (key: string, by: number) => save({ lines: s.cart.lines.map((l) => (l.key === key ? { ...l, qty: l.qty + by } : l)) });
  // The empty cart explains itself, so it is not repeated as a problem.
  const problems = s.blockers.filter((b) => b !== 'sale_empty' && b !== 'discount_pending');
  const ready = s.blockers.length === 0;

  return (
    <>
      <PageHeader
        back={<BackLink to="/team/till">{t('pos.title')}</BackLink>}
        title={s.client?.name ?? t('pos.counter_sale')}
        description={
          s.visit ? (
            <span className="tabular">{t('pos.visit_line', { code: s.visit.code, date: `${date(s.visit.starts, s.timeZone)} ${time(s.visit.starts, s.timeZone)}` })}</span>
          ) : (
            t('pos.counter_hint')
          )
        }
      />
      <div className="grid gap-8 lg:grid-cols-[1fr_22rem] lg:items-start">
        <div className="grid min-w-0 gap-5">
          {s.payer && <Note>{t('pos.group_payer', { payer: s.payer.name })}</Note>}
          {problems.length > 0 && (
            <Note tone="attention" title={t('pos.not_ready')} live>
              <ul className="list-disc pl-4">
                {problems.map((b) => (
                  <li key={b}>{t(errorKey(b))}</li>
                ))}
              </ul>
            </Note>
          )}
          {s.lines.length > 0 ? (
            <List label={t('pos.items')}>
              {s.lines.map((l) => (
                <Row
                  key={l.key}
                  amount
                  title={pick(l.title)}
                  detail={
                    <>
                      {l.qty > 1 && <span className="tabular block">{t('pos.each', { price: money(l.unitPrice) })}</span>}
                      {l.discount > 0 && <span className="tabular block">{t('pos.after_discount', { amount: money(l.discount) })}</span>}
                      {l.prepaid && (
                        <Badge className="mt-1" icon={PackageCheck}>
                          {t('pos.from_package')}
                        </Badge>
                      )}
                    </>
                  }
                  end={
                    <>
                      {edits && l.kind === 'product' && (
                        <span className="flex items-center">
                          <Button
                            variant="ghost"
                            size="icon"
                            disabled={cart.busy || l.qty < 2}
                            aria-label={t('pos.one_less', { item: pick(l.title) })}
                            onClick={() => quantity(l.key, -1)}
                          >
                            <Minus aria-hidden />
                          </Button>
                          <span className="tabular min-w-6 text-center font-bold">{l.qty}</span>
                          <Button
                            variant="ghost"
                            size="icon"
                            disabled={cart.busy || l.qty > 98}
                            aria-label={t('pos.one_more', { item: pick(l.title) })}
                            onClick={() => quantity(l.key, 1)}
                          >
                            <Plus aria-hidden />
                          </Button>
                        </span>
                      )}
                      <span className="tabular min-w-24 text-right font-bold">{money(l.net)}</span>
                      {edits && (!l.prepaid || manager) && (
                        <Menu
                          trigger={
                            <Button variant="ghost" size="icon" aria-label={t('pos.line_actions', { item: pick(l.title) })}>
                              <Ellipsis aria-hidden />
                            </Button>
                          }
                        >
                          {!l.prepaid && ['service', 'product'].includes(l.kind) && (
                            <MenuItem onSelect={() => setOpen({ discount: l.key })}>
                              <Percent aria-hidden /> {t('pos.add_discount')}
                            </MenuItem>
                          )}
                          {(l.kind === 'product' || (l.kind === 'service' && manager)) && (
                            <MenuItem onSelect={() => setOpen({ split: l })}>
                              <Users aria-hidden /> {t('pos.who_worked')}
                            </MenuItem>
                          )}
                          {!l.fromVisit && (
                            <MenuItem onSelect={() => removeLine(l.key)}>
                              <Trash2 aria-hidden /> {t('common.remove')}
                            </MenuItem>
                          )}
                        </Menu>
                      )}
                    </>
                  }
                />
              ))}
            </List>
          ) : (
            <p className="rounded-xl border border-dashed border-input px-5 py-6 text-muted-foreground">{t('pos.empty_cart')}</p>
          )}
          {s.visit && edits && <PackageOffers visitId={s.visit.id} saleId={s.id} />}
          {edits && (
            <div className="grid grid-cols-2 gap-2 max-sm:*:justify-start max-sm:*:text-left sm:flex sm:flex-wrap">
              <Button variant="secondary" onClick={() => setOpen('items')}>
                <ShoppingBag aria-hidden /> {t('pos.add_product')}
              </Button>
              {branch.features.includes('stored_value') && (
                <Button variant="outline" onClick={() => setOpen('stored')}>
                  <Gift aria-hidden /> {t('pos.add_stored')}
                </Button>
              )}
              <Button variant="outline" onClick={() => setOpen({ discount: null })}>
                <Percent aria-hidden /> {t('pos.add_discount')}
              </Button>
              <Button variant="outline" onClick={() => setOpen('promo')}>
                <Tag aria-hidden /> {t('pos.promo')}
              </Button>
              <Button variant="outline" onClick={() => setOpen('tips')}>
                <HandCoins aria-hidden /> {t('pos.tip')}
              </Button>
              {!s.visit && (
                <Button variant="outline" onClick={() => setOpen('client')}>
                  <UserRound aria-hidden /> {t(s.client ? 'pos.change_client' : 'pos.pick_client')}
                </Button>
              )}
            </div>
          )}
          {s.cart.discounts.length > 0 && (
            <List label={t('pos.discounts')}>
              {s.cart.discounts.map((d) => {
                const line = s.lines.find((l) => l.key === d.lineKey);
                const waits = s.pendingDiscounts.includes(d.id);
                return (
                  <Row
                    key={d.id}
                    amount
                    title={line ? t('pos.discount_on', { item: pick(line.title) }) : t('pos.discount_all')}
                    detail={d.reason}
                    end={
                      <>
                        {waits && (
                          <Badge tone="attention" icon={Hourglass}>
                            {t('pos.waits_approval')}
                          </Badge>
                        )}
                        <span className="tabular font-bold">−{money(s.discounts[d.id] ?? 0)}</span>
                        {edits && (
                          <Button
                            variant="ghost"
                            size="icon"
                            disabled={cart.busy}
                            aria-label={t('pos.remove_discount', { reason: d.reason })}
                            onClick={() => save({ discounts: s.cart.discounts.filter((x) => x.id !== d.id) })}
                          >
                            <Trash2 aria-hidden />
                          </Button>
                        )}
                      </>
                    }
                  />
                );
              })}
            </List>
          )}
          {s.pendingDiscounts.length > 0 && (
            <Note
              tone="attention"
              action={
                manager && (
                  <Button busy={approve.busy} onClick={() => approve.run({ path: at(`sales/${s.id}/approve-discounts`), body: { version: s.version } })}>
                    {t('pos.approve_discount')}
                  </Button>
                )
              }
            >
              {t(manager ? 'pos.approve_hint' : 'pos.ask_manager')}
            </Note>
          )}
        </div>
        <section aria-labelledby="sum" className="rounded-xl border border-border bg-card p-5 lg:sticky lg:top-24">
          <h2 id="sum" className="mb-3">
            {t('pos.summary')}
          </h2>
          <Totals totals={s.totals} deposit={s.totals.deposit} promo={s.promo} membership={s.membership} />
          {edits && (
            <Button size="lg" className="mt-5 hidden w-full lg:inline-flex" disabled={!ready} busy={issue.busy} onClick={() => setOpen('issue')}>
              {t('pos.issue')}
            </Button>
          )}
          {edits && (
            <Button variant="outline" className="mt-5 w-full lg:mt-2" onClick={() => setOpen('discard')}>
              <Trash2 aria-hidden /> {t('pos.discard')}
            </Button>
          )}
        </section>
      </div>
      {edits && (
        <div data-dock className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-between gap-4 border-t border-border bg-card px-4 pb-safe pt-3 lg:hidden">
          <p>
            <span className="block text-sm text-muted-foreground">{t('pos.due')}</span>
            <span className="tabular text-xl font-bold">{money(s.totals.due)}</span>
          </p>
          <Button size="lg" className="min-w-0 shrink" disabled={!ready} busy={issue.busy} onClick={() => setOpen('issue')}>
            {t('pos.issue')}
          </Button>
        </div>
      )}

      {(open === 'items' || open === 'stored') && (
        <AddItems
          stored={open === 'stored'}
          busy={cart.busy}
          onClose={close}
          onAdd={(line) => {
            const same = line.kind === 'product' ? s.cart.lines.find((l) => l.kind === 'product' && l.refId === line.refId) : undefined;
            if (same) quantity(same.key, 1);
            else save({ lines: [...s.cart.lines, line] });
          }}
        />
      )}
      {open === 'client' && <ClientPicker current={s.client} busy={cart.busy} onClose={close} onPick={(id) => save({}, id)} />}
      {open === 'promo' && <PromoSheet current={s.cart.promo} busy={cart.busy} onClose={close} onSave={(promo) => save({ promo })} />}
      {open === 'tips' && <TipSheet tips={s.cart.tips} busy={cart.busy} onClose={close} onSave={(tips) => save({ tips })} />}
      {open !== null && typeof open === 'object' && 'discount' in open && (
        <DiscountSheet
          item={s.lines.find((l) => l.key === open.discount) ?? null}
          manager={manager}
          busy={cart.busy}
          onClose={close}
          onSave={(d) => save({ discounts: [...s.cart.discounts, d] })}
        />
      )}
      {open !== null && typeof open === 'object' && 'split' in open && (
        <SplitSheet
          line={open.split}
          busy={cart.busy}
          onClose={close}
          onSave={(staff) =>
            save(
              open.split.kind === 'service'
                ? { splits: { ...s.cart.splits, [open.split.key]: staff } }
                : { lines: s.cart.lines.map((l) => (l.key === open.split.key ? { ...l, staff } : l)) },
            )
          }
        />
      )}
      <Confirm
        open={open === 'issue'}
        onOpenChange={(o) => !o && close()}
        destructive={false}
        title={t('pos.issue_title', { amount: money(s.totals.total) })}
        body={t('pos.issue_body')}
        action={t('pos.issue')}
        busy={issue.busy}
        onConfirm={() => issue.run({ path: at(`sales/${s.id}/issue`), body: { version: s.version, total: s.totals.total } })}
      />
      <Confirm
        open={open === 'discard'}
        onOpenChange={(o) => !o && close()}
        title={t('pos.discard_title')}
        body={t(s.visit ? 'pos.discard_visit' : 'pos.discard_body')}
        action={t('pos.discard')}
        busy={discard.busy}
        onConfirm={() => discard.run({ path: at(`sales/${s.id}/discard`), body: { version: s.version } })}
      />
    </>
  );
}
