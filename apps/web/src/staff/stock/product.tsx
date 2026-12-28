import { useQuery } from '@tanstack/react-query';
import { Ban, CalendarClock } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { PageHeader } from '@/components/chrome';
import { LoadedPage } from '@/components/page';
import { Badge, Button, Choices, Empty, Facts, Field, Input, MoneyInput, Note, Sheet, Textarea } from '@/components/ui';
import { get } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { useBranch, useSession } from '@/lib/session';
import { useAction } from '@/lib/use-action';
import { OrderForm } from './order-form.tsx';
import { AmountInput, BackLink, List, type Product, Row, Section, useAmount, useToday } from './parts.tsx';
import { ProductForm } from './product-form.tsx';

interface Lot {
  id: string;
  code: string;
  expiresOn: string | null;
  costPer1000: number | null;
  state: 'ok' | 'quarantine' | 'recalled';
  note: string;
  qty: number;
}
type MoveKind = 'opening' | 'receive' | 'consume' | 'sale' | 'sale_return' | 'waste' | 'sample' | 'transfer_out' | 'transfer_in' | 'count' | 'supplier_return';
interface Move {
  id: string;
  kind: MoveKind;
  qty: number;
  cost: number | null;
  reason: string;
  at: number;
  lot: string;
  actor: string | null;
}
interface Detail {
  product: Pick<
    Product,
    'id' | 'sku' | 'barcode' | 'name' | 'kind' | 'baseUnit' | 'packSize' | 'price' | 'nextPrice' | 'nextPriceAt' | 'lotTracked' | 'status' | 'version' | 'reorderAt' | 'ordered'
  > & {
    used: boolean;
  };
  lots: Lot[];
  moves: Move[];
  showsCost: boolean;
  elsewhere: { name: string; qty: number }[];
  next: string | null;
}
type Open = { sheet: 'edit' | 'opening' | 'reorder' | 'order' } | { sheet: 'remove' | 'state'; lot: Lot } | null;

export default function ProductPage() {
  const { productId = '' } = useParams();
  const { t } = useI18n();
  const branch = useBranch();
  const query = useQuery({ queryKey: ['stock', branch.id, 'product', productId], queryFn: () => get<Detail>(`/v1/branches/${branch.id}/stock/products/${productId}?limit=20`) });
  return (
    <LoadedPage query={query} title={t('stock.title')} back={<BackLink to="/team/stock">{t('stock.title')}</BackLink>}>
      {(d) => <View key={d.product.id} d={d} title={t('stock.title')} />}
    </LoadedPage>
  );
}

function View({ d, title }: { d: Detail; title: string }) {
  const { t, money, date, localDate } = useI18n();
  const branch = useBranch();
  const { amount, packs } = useAmount();
  const { can } = useSession();
  const go = useNavigate();
  const [open, setOpen] = useState<Open>(null);
  const p = d.product;
  const manage = can('stock.manage');
  const today = useToday();
  const usable = (l: Lot) => l.state === 'ok' && (l.expiresOn === null || l.expiresOn >= today);
  const total = d.lots.filter(usable).reduce((a, l) => a + l.qty, 0);
  const close = () => setOpen(null);
  const keep = useAction({ refresh: [['stock'], ['money']], success: 'stock.price_kept' });
  return (
    <>
      <PageHeader
        back={<BackLink to="/team/stock">{title}</BackLink>}
        title={p.name}
        description={t('stock.on_shelf', { amount: packs(total, p.baseUnit, p.packSize) })}
        actions={
          manage && (
            <>
              {p.status === 'active' && <Button onClick={() => setOpen({ sheet: 'order' })}>{t('stock.order_this')}</Button>}
              <Button variant="outline" onClick={() => setOpen({ sheet: 'edit' })}>
                {t('stock.edit_product')}
              </Button>
            </>
          )
        }
      />
      {p.status === 'retired' && (
        <Note tone="attention" className="mb-6">
          {t('stock.is_retired')}
        </Note>
      )}
      <div className="grid gap-x-10 lg:grid-cols-[1fr_20rem]">
        <div className="min-w-0">
          <Section
            title={t('stock.lots')}
            action={
              can('stock.approve') && (
                <Button variant="outline" onClick={() => setOpen({ sheet: 'opening' })}>
                  {t('stock.enter_existing')}
                </Button>
              )
            }
          >
            {d.lots.length === 0 ? (
              <Empty title={t('stock.no_lots')}>{t('stock.no_lots_hint')}</Empty>
            ) : (
              <List label={t('stock.lots')}>
                {d.lots.map((l) => (
                  <Row
                    key={l.id}
                    title={t('stock.lot', { code: l.code })}
                    detail={
                      <>
                        {l.expiresOn ? t('stock.expires_on', { date: localDate(l.expiresOn, 'full') }) : t('stock.no_expiry')}
                        {l.costPer1000 !== null && d.showsCost && (
                          <span className="block">{t('stock.pack_cost', { cost: money(Math.round((l.costPer1000 * p.packSize) / 1000)) })}</span>
                        )}
                        {l.state !== 'ok' && l.note && <span className="block">{l.note}</span>}
                      </>
                    }
                    end={
                      <>
                        {l.state !== 'ok' ? (
                          <Badge tone="destructive" icon={Ban}>
                            {t(`stock.state.${l.state}`)}
                          </Badge>
                        ) : (
                          l.expiresOn &&
                          l.expiresOn < today && (
                            <Badge tone="destructive" icon={CalendarClock}>
                              {t('stock.expired')}
                            </Badge>
                          )
                        )}
                        <span className="tabular font-bold">{amount(l.qty, p.baseUnit)}</span>
                      </>
                    }
                  >
                    {manage && l.qty > 0 && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Button variant="outline" onClick={() => setOpen({ sheet: 'remove', lot: l })}>
                          {t('stock.take_off')}
                        </Button>
                        <Button variant="outline" onClick={() => setOpen({ sheet: 'state', lot: l })}>
                          {t('stock.hold_or_recall')}
                        </Button>
                      </div>
                    )}
                  </Row>
                ))}
              </List>
            )}
          </Section>
          <History d={d} />
        </div>
        <aside aria-label={t('stock.about')} className="order-first lg:order-none">
          <Section title={t('stock.about')}>
            <Facts
              items={[
                { key: 'kind', label: t('stock.kind'), value: t(`stock.kind.${p.kind}`) },
                ...(p.price !== null ? [{ key: 'price', label: t('stock.price'), value: money(p.price) }] : []),
                ...(p.nextPrice !== null && p.nextPriceAt !== null
                  ? [
                      {
                        key: 'next',
                        label: t('stock.next_price'),
                        value: t('stock.price_from', { price: money(p.nextPrice), date: date(p.nextPriceAt, branch.timeZone, 'medium') }),
                      },
                    ]
                  : []),
                { key: 'pack', label: t('stock.pack_size'), value: amount(p.packSize, p.baseUnit) },
                { key: 'sku', label: t('stock.sku'), value: p.sku },
                ...(p.barcode ? [{ key: 'barcode', label: t('stock.barcode'), value: p.barcode }] : []),
                { key: 'reorder', label: t('stock.reorder_at'), value: p.reorderAt === null ? t('stock.not_watched') : packs(p.reorderAt, p.baseUnit, p.packSize) },
                ...(p.ordered > 0 ? [{ key: 'ordered', label: t('stock.on_order'), value: packs(p.ordered, p.baseUnit, p.packSize) }] : []),
                ...d.elsewhere.map((e) => ({ key: e.name, label: e.name, value: amount(e.qty, p.baseUnit) })),
              ]}
            />
            {manage && (
              <div className="mt-4 flex flex-wrap gap-2">
                <Button variant="outline" onClick={() => setOpen({ sheet: 'reorder' })}>
                  {t('stock.set_reorder')}
                </Button>
                {p.nextPrice !== null && (
                  <Button variant="outline" busy={keep.busy} onClick={() => keep.run({ path: `/v1/stock/products/${p.id}/planned-price/cancel`, body: { version: p.version } })}>
                    {t('stock.keep_price')}
                  </Button>
                )}
              </div>
            )}
          </Section>
        </aside>
      </div>
      {open?.sheet === 'order' && <OrderForm start={[p]} onClose={close} onSaved={(id) => go(`/team/purchases/${id}`)} />}
      {open?.sheet === 'edit' && <ProductForm product={p} onClose={close} />}
      {open?.sheet === 'reorder' && <Reorder p={p} onClose={close} />}
      {open?.sheet === 'opening' && <Opening p={p} onClose={close} />}
      {open?.sheet === 'remove' && <Remove p={p} lot={open.lot} onClose={close} />}
      {open?.sheet === 'state' && <LotState lot={open.lot} onClose={close} />}
    </>
  );
}

function History({ d }: { d: Detail }) {
  const { t, money, date, time } = useI18n();
  const { amount } = useAmount();
  const branch = useBranch();
  const [older, setOlder] = useState<{ moves: Move[]; next: string | null }>({ moves: [], next: d.next });
  const [busy, setBusy] = useState(false);
  const more = async () => {
    setBusy(true);
    try {
      const r = await get<Detail>(`/v1/branches/${branch.id}/stock/products/${d.product.id}?limit=30&cursor=${older.next}`);
      setOlder({ moves: [...older.moves, ...r.moves], next: r.next });
    } finally {
      setBusy(false);
    }
  };
  const seen = new Set(d.moves.map((m) => m.id));
  const moves = [...d.moves, ...older.moves.filter((m) => !seen.has(m.id))];
  return (
    <Section title={t('stock.history')}>
      {moves.length === 0 ? (
        <p className="text-muted-foreground">{t('stock.no_history')}</p>
      ) : (
        <List label={t('stock.history')}>
          {moves.map((m) => (
            <Row
              key={m.id}
              title={t(`stock.move.${m.kind}`)}
              detail={
                <>
                  {t('stock.move_detail', { date: date(m.at, branch.timeZone, 'short'), time: time(m.at, branch.timeZone), lot: m.lot })}
                  {m.actor && <span className="block">{m.actor}</span>}
                  {m.reason && <span className="block">{m.reason}</span>}
                </>
              }
              end={
                <span className="tabular text-right">
                  <span className="block font-bold">
                    {m.qty > 0 ? '+' : '−'}
                    {amount(Math.abs(m.qty), d.product.baseUnit)}
                  </span>
                  {m.cost !== null && <span className="block text-sm text-muted-foreground">{money(m.cost)}</span>}
                </span>
              }
            />
          ))}
        </List>
      )}
      {older.next && (
        <Button variant="outline" className="mt-3" busy={busy} onClick={more}>
          {t('stock.older')}
        </Button>
      )}
    </Section>
  );
}

type SheetProps = { p: Detail['product']; onClose(): void };

function Reorder({ p, onClose }: SheetProps) {
  const { t } = useI18n();
  const branch = useBranch();
  const [qty, setQty] = useState(p.reorderAt);
  const save = useAction({ refresh: [['stock', branch.id]], onDone: onClose });
  const run = (value: number | null) => save.run({ method: 'PUT', path: `/v1/branches/${branch.id}/stock/products/${p.id}/reorder`, body: { qty: value } });
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('stock.set_reorder')}
      description={t('stock.reorder_hint')}
      footer={
        <>
          {p.reorderAt !== null && (
            <Button variant="outline" busy={save.busy} onClick={() => run(null)}>
              {t('stock.stop_watching')}
            </Button>
          )}
          <Button busy={save.busy} disabled={qty === null} onClick={() => run(qty)}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <AmountInput label={t('stock.reorder_at')} value={qty} onValue={setQty} unit={p.baseUnit} packSize={p.packSize} />
    </Sheet>
  );
}

function Opening({ p, onClose }: SheetProps) {
  const { t } = useI18n();
  const branch = useBranch();
  const [qty, setQty] = useState<number | null>(null);
  const [cost, setCost] = useState<number | null>(null);
  const [lotCode, setLot] = useState('');
  const [expiresOn, setExpires] = useState('');
  const save = useAction({ refresh: [['stock', branch.id]], onDone: onClose });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (qty) save.run({ path: `/v1/branches/${branch.id}/stock/products/${p.id}/opening`, body: { qty, cost, lotCode, expiresOn: expiresOn || null } });
  };
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('stock.enter_existing')}
      description={t('stock.enter_existing_hint')}
      footer={
        <Button type="submit" form="opening" busy={save.busy} disabled={!qty}>
          {t('stock.add_to_shelf')}
        </Button>
      }
    >
      <form id="opening" onSubmit={submit} className="grid gap-5">
        <AmountInput label={t('stock.quantity')} value={qty} onValue={setQty} unit={p.baseUnit} packSize={p.packSize} />
        <Field label={t('stock.lot_code')} optional={!p.lotTracked}>
          <Input required={p.lotTracked} maxLength={60} value={lotCode} onChange={(e) => setLot(e.target.value)} />
        </Field>
        <Field label={t('stock.expiry')} optional>
          <Input type="date" value={expiresOn} onChange={(e) => setExpires(e.target.value)} />
        </Field>
        <Field label={t('stock.total_cost')} optional hint={t('stock.total_cost_hint')}>
          <MoneyInput value={cost} onValue={setCost} />
        </Field>
      </form>
    </Sheet>
  );
}

function Remove({ p, lot, onClose }: SheetProps & { lot: Lot }) {
  const { t } = useI18n();
  const { amount } = useAmount();
  const branch = useBranch();
  const [kind, setKind] = useState<'waste' | 'sample' | 'supplier_return'>('waste');
  const [qty, setQty] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const save = useAction({ refresh: [['stock', branch.id]], onDone: onClose });
  const tooMuch = qty !== null && qty > lot.qty;
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('stock.take_off')}
      description={t('stock.lot_amount', { lot: lot.code, amount: amount(lot.qty, p.baseUnit) })}
      footer={
        <Button
          busy={save.busy}
          disabled={!qty || tooMuch || !reason.trim()}
          onClick={() => save.run({ path: `/v1/branches/${branch.id}/stock/lots/${lot.id}/remove`, body: { kind, qty, reason } })}
        >
          {t('stock.take_off')}
        </Button>
      }
    >
      <div className="grid gap-5">
        <Choices<'waste' | 'sample' | 'supplier_return'>
          label={t('stock.take_off')}
          value={kind}
          onValue={setKind}
          options={(['waste', 'sample', 'supplier_return'] as const).map((k) => ({ value: k, label: t(`stock.remove.${k}`) }))}
        />
        <AmountInput label={t('stock.quantity')} value={qty} onValue={setQty} unit={p.baseUnit} packSize={p.packSize} />
        {tooMuch && (
          <Note tone="destructive" live>
            {t('stock.more_than_lot')}
          </Note>
        )}
        <Field label={t('common.reason')}>
          <Textarea maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}

function LotState({ lot, onClose }: { lot: Lot; onClose(): void }) {
  const { t } = useI18n();
  const { can } = useSession();
  const branch = useBranch();
  const [state, setState] = useState(lot.state);
  const [note, setNote] = useState('');
  const save = useAction({ refresh: [['stock', branch.id]], onDone: onClose });
  const approve = can('stock.approve');
  return (
    <Sheet
      open
      onOpenChange={onClose}
      title={t('stock.hold_or_recall')}
      description={t('stock.lot_state_hint', { lot: lot.code })}
      footer={
        <Button
          busy={save.busy}
          disabled={state === lot.state || !note.trim()}
          onClick={() => save.run({ path: `/v1/branches/${branch.id}/stock/lots/${lot.id}/state`, body: { state, note } })}
        >
          {t('common.save')}
        </Button>
      }
    >
      <div className="grid gap-5">
        <Choices<Lot['state']>
          label={t('common.status')}
          value={state}
          onValue={setState}
          options={(['ok', 'quarantine', 'recalled'] as const).map((s) => ({
            value: s,
            label: t(`stock.state.${s}`),
            hint: t(`stock.state_hint.${s}`),
            disabled: !approve && (lot.state === 'recalled' || (s === 'ok' && lot.state !== 'ok')),
          }))}
        />
        <Field label={t('common.reason')}>
          <Textarea maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Sheet>
  );
}
